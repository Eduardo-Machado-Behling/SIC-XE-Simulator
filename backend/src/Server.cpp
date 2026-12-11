#include "Server.hpp"

#include <regex>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "api/ApiError.hpp"
#include "architecture/InfoSerializer.hpp"
#include "language/LanguageServer.hpp"

using json = nlohmann::json;

namespace {

// httplib percent-decodes the path before routing and lets `:param` match a
// trailing '/'. Without this check, `/sessions/<id>%2Fprojects` would run
// GET /sessions/{sessionId}/projects and `/sessions/<id>/` would run
// GET /sessions/{sessionId}. No documented path has an encoded '/' in a
// segment or ends with '/', so such requests get 404 not-found instead.
// The query string (e.g. ?path=src%2Fmain.asm) is not affected.
bool is_unroutable_path(const httplib::Request& req) {
    if (req.path.size() > 1 && req.path.back() == '/')
        return true;

    const std::string_view target = req.target;
    const std::string_view path = target.substr(0, target.find('?'));
    for (std::size_t i = 0; i + 2 < path.size(); ++i) {
        if (path[i] == '%' && path[i + 1] == '2' && (path[i + 2] == 'F' || path[i + 2] == 'f'))
            return true;
    }
    return false;
}

} // namespace

Server::Server(Simulator& simulator)
    : m_simulator(simulator) {
    set_max_body_bytes(kDefaultMaxBodyBytes);

    // httplib's default sets SO_REUSEPORT, which lets a second process bind
    // the same port and take part of the connections; with sessions held in
    // memory that makes them randomly "not found". Bind exclusively instead,
    // so a second server fails to start.
    this->set_socket_options([](socket_t sock) {
#ifdef _WIN32
        httplib::set_socket_opt(sock, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, 1);
#else
        httplib::set_socket_opt(sock, SOL_SOCKET, SO_REUSEADDR, 1);
#endif
    });
}

void Server::setup(int port) {
    setup_cors();
    setup_errors();
    setup_http();
    setup_ws();
    setup_language_ws();

    m_port = port;
}

void Server::set_max_body_bytes(std::size_t bytes) {
    this->set_payload_max_length(bytes);
}

void Server::set_session_limits(const session::StoreLimits& limits) {
    m_sessions.set_limits(limits);
}

void Server::set_host(const std::string& host) {
    m_host = host;
}
void Server::set_socket_flags(int socket_flags) {
    m_socket_flags = socket_flags;
}
bool Server::listen() {
    if (!this->bind_to_port(m_host, m_port, m_socket_flags)) {
        std::cerr << "Failed to bind " << m_host << ':' << m_port << " (is another server using it?)" << std::endl;
        return false;
    }
    // Printed only once the port is ours; the API tests wait for this line.
    std::cout << "Listening on " << m_host << ':' << m_port << std::endl;
    return this->listen_after_bind();
}

void Server::setup_cors() {
    this->set_pre_routing_handler([](const httplib::Request& req, httplib::Response& res) {
        res.set_header("Access-Control-Allow-Origin", "*");

        res.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");

        res.set_header("Access-Control-Allow-Headers", "Content-Type");

        if (req.method == "OPTIONS") {
            res.status = 204;

            return httplib::Server::HandlerResponse::Handled;
        }

        if (is_unroutable_path(req)) {
            const api::ApiError error = api::route_not_found();
            res.status = error.status;
            res.set_content(error.to_json().dump(), "application/json");

            return httplib::Server::HandlerResponse::Handled;
        }

        return httplib::Server::HandlerResponse::Unhandled;
    });
}

void Server::setup_http() {
    // Documented API: api_spec/openapi.yaml.
    this->setup_http_api();
}

// The payload of `breakpoints`: an array of {"file": string, "lines": [integers >= 1]}.
static std::vector<BreakpointSpec> parse_breakpoints(const std::string& text) {
    const char* const problem = "breakpoints must be a JSON array of {file, lines}";
    const json parsed = json::parse(text, nullptr, false);
    if (!parsed.is_array())
        throw std::runtime_error(problem);

    std::vector<BreakpointSpec> specs;
    for (const json& item : parsed) {
        if (!item.is_object() || !item.contains("file") || !item["file"].is_string() ||
            !item.contains("lines") || !item["lines"].is_array())
            throw std::runtime_error(problem);
        BreakpointSpec spec{item["file"].get<std::string>(), {}};
        for (const json& line : item["lines"]) {
            if (!line.is_number_integer() || line.get<long long>() < 1)
                throw std::runtime_error(problem);
            spec.lines.push_back(static_cast<std::size_t>(line.get<long long>()));
        }
        specs.push_back(std::move(spec));
    }
    return specs;
}

// TODO: this a Jerry-rig, a Jury-rig, a Makeshift solution, a MacGyver, a Quick fix, a Kludge, ...
enum class Command { LOAD_PROJECT, LOAD_FILE, RESET, CLEAR, STEP, INPUT, BACK, BREAKPOINTS, INTERRUPT, TIMERBASE, UNDOLIMIT, DEVICE, POKE };

constexpr std::size_t MAX_STEP_COUNT = 10000;
constexpr std::size_t MAX_LEAN_STEP_COUNT = 20000;

const std::vector<std::pair<std::regex, Command>> patterns = {
    {std::regex{R"(^load \$([0-9a-fA-F-]{36})/([0-9a-fA-F-]{36})$)"}, Command::LOAD_PROJECT},
    // load [@<hex address>] [relocate ]%<path> [%<path> ...]; paths are separated by " %".
    // "relocate" makes the linker relocate (the loader is then absolute).
    {std::regex{R"(^load (?:@([0-9a-fA-F]+) )?(?:(relocate) )?%(.+)$)"}, Command::LOAD_FILE},
    {std::regex{R"(^reset$)"}, Command::RESET},
    {std::regex{R"(^clear$)"}, Command::CLEAR},
    // step [<count>] [lean]; a count is 1..10000, or 1..20000 for a lean batch (checked below).
    {std::regex{R"(^step(?: ([0-9]{1,6}))?( lean)?$)"}, Command::STEP},
    // input [<text>]; the text is the rest of the line, as typed (no text is an empty line).
    {std::regex{R"(^input(?: (.*))?$)"}, Command::INPUT},
    // device attach <dd> latch|clock | detach <dd> | set <dd> <hh>; the simulator parses the rest.
    {std::regex{R"(^device(?: (.*))?$)"}, Command::DEVICE},
    // poke <hex address> <hex bytes>; the simulator parses the rest.
    {std::regex{R"(^poke(?: (.*))?$)"}, Command::POKE},
    {std::regex{R"(^back$)"}, Command::BACK},
    // interrupt <hex device>; timerbase <n>: the argument is checked in the handler, for its own message.
    {std::regex{R"(^interrupt(?: (.*))?$)"}, Command::INTERRUPT},
    {std::regex{R"(^timerbase(?: (.*))?$)"}, Command::TIMERBASE},
    {std::regex{R"(^undolimit$)"}, Command::UNDOLIMIT},
    // breakpoints <json>: an array of {file, lines}, checked by parse_breakpoints.
    {std::regex{R"(^breakpoints (.*)$)"}, Command::BREAKPOINTS},
};

void Server::setup_ws() {
    this->WebSocket("/ws", [this](const httplib::Request&, httplib::ws::WebSocket& ws) {
        std::cout << "WebSocket client connected" << std::endl;

        // One machine per connection: clients must never see each other's program.
        Simulator simulator;
        std::string message;

        while (ws.read(message)) {
            std::cout << "[RECV]: " << message << '\n';

            json request;
            try {
                request = json::parse(message);
            } catch (const json::parse_error&) {
                const json response = {
                    {"id", nullptr},
                    {"error", api::invalid_request("Request body must be valid JSON").to_json()}};
                ws.send(response.dump());
                continue;
            }

            const json id = request.is_object() && request.contains("id")
                                ? request["id"]
                                : json(nullptr);
            json response;

            {
                const std::size_t eventStart = simulator.event_count();
                // A lean command answers with the lean form, an error too: a failed batch can hold 20000 instructions.
                bool leanCommand = false;
                const auto attachChanges = [&](json& problem) {
                    if (leanCommand) {
                        problem["lean"] = simulator.lean_since(eventStart);
                        return;
                    }
                    const EventBatch changed = simulator.event_batch(eventStart);
                    if (!changed.events.empty())
                        problem["events"] = changed.events;
                };

                try {
                    if (!request.is_object())
                        throw api::invalid_request("WebSocket request must be a JSON object");
                    if (id.is_null())
                        throw api::invalid_request("WebSocket request is missing a non-null id");
                    if (!request.contains("type") || request["type"] != "command")
                        throw api::invalid_request("WebSocket request type must be 'command'");
                    if (!request.contains("payload") || !request["payload"].is_string())
                        throw api::invalid_request("WebSocket command payload must be a string");

                    const std::string commandText = request["payload"].get<std::string>();
                    bool matched = false;

                    for (const auto& [pattern, command] : patterns) {
                        std::smatch match;
                        if (!std::regex_match(commandText, match, pattern))
                            continue;

                        matched = true;
                        switch (command) {
                            case Command::LOAD_PROJECT: {
                                const session::StoredProject stored =
                                    m_sessions.get_project(match[1], match[2]);
                                Project project;
                                project.id = stored.id;
                                project.name = stored.name;
                                project.architecture = stored.architecture;
                                project.files.insert(stored.files.begin(), stored.files.end());
                                const Project& loadedProject = simulator.load_project(std::move(project));
                                json proj;
                                to_json(proj, loadedProject);

                                const ArchitectureInfo* info = simulator.currentInfo();
                                response = {{"id", id},
                                            {"result", json{{"project", proj},
                                                             {"arch", InfoSerializer::serialize(*info)}}}};
                                break;
                            }
                            case Command::LOAD_FILE: {
                                const std::string address = match[1];
                                if (address.size() > 8)
                                    throw std::runtime_error("load address out of range");
                                std::vector<std::string> paths;
                                const std::string list = match[3];
                                const bool relocateInLinker = match[2].matched;
                                for (std::size_t from = 0;;) {
                                    const std::size_t next = list.find(" %", from);
                                    paths.push_back(list.substr(from, next == std::string::npos ? std::string::npos : next - from));
                                    if (next == std::string::npos)
                                        break;
                                    from = next + 2;
                                }
                                const EventBatch batch = simulator.load_files(
                                    paths, address.empty() ? 0 : std::stoull(address, nullptr, 16), relocateInLinker);
                                response = {{"id", id}, {"result", batch.serialize()}};
                                break;
                            }
                            case Command::RESET: {
                                const EventBatch batch = simulator.reset();
                                response = {{"id", id}, {"result", batch.serialize()}};
                                break;
                            }
                            case Command::CLEAR: {
                                const EventBatch batch = simulator.clear();
                                response = {{"id", id}, {"result", batch.serialize()}};
                                break;
                            }
                            case Command::STEP: {
                                std::size_t count = 1;
                                leanCommand = match[2].matched;
                                const std::size_t most = leanCommand ? MAX_LEAN_STEP_COUNT : MAX_STEP_COUNT;
                                if (match[1].matched) {
                                    count = std::stoul(match[1].str());
                                    if (count < 1 || count > most)
                                        throw std::runtime_error("step count must be between 1 and " + std::to_string(most));
                                }
                                if (leanCommand) {
                                    response = {{"id", id}, {"result", simulator.step_lean(count)}};
                                } else {
                                    const EventBatch batch = simulator.step(count);
                                    response = {{"id", id}, {"result", batch.events}};
                                }
                                break;
                            }
                            case Command::POKE: {
                                const EventBatch batch = simulator.poke(match[1].str());
                                response = {{"id", id}, {"result", batch.events}};
                                break;
                            }
                            case Command::DEVICE: {
                                response = {{"id", id}, {"result", simulator.device(match[1].str())}};
                                break;
                            }
                            case Command::BREAKPOINTS: {
                                response = {{"id", id}, {"result", simulator.set_breakpoints(parse_breakpoints(match[1].str()))}};
                                break;
                            }
                            case Command::INTERRUPT: {
                                // interrupt <dd> [n]: n signals at once (a clock's ticks that came due together), 1 to 255.
                                std::smatch args;
                                const std::string text = match[1].str();
                                if (!std::regex_match(text, args, std::regex{"([0-9A-Fa-f]{1,2})(?: ([0-9]{1,3}))?"}) ||
                                    (args[2].matched && (std::stoul(args[2].str()) < 1 || std::stoul(args[2].str()) > 255)))
                                    throw std::runtime_error("interrupt takes a device number from 00 to FF, and optionally a count from 1 to 255");
                                const auto count = args[2].matched ? static_cast<unsigned>(std::stoul(args[2].str())) : 1u;
                                response = {{"id", id},
                                            {"result", simulator.interrupt(static_cast<std::uint8_t>(std::stoul(args[1].str(), nullptr, 16)), count)}};
                                break;
                            }
                            case Command::UNDOLIMIT: {
                                response = {{"id", id}, {"result", {{"limit", simulator.undo_limit()}}}};
                                break;
                            }
                            case Command::TIMERBASE: {
                                const std::string text = match[1].str();
                                if (!std::regex_match(text, std::regex{"[0-9]{1,7}"}) || std::stoul(text) < 1 || std::stoul(text) > 1000000)
                                    throw std::runtime_error("timerbase takes a whole number from 1 to 1000000");
                                response = {{"id", id}, {"result", simulator.timer_base(static_cast<std::uint32_t>(std::stoul(text))).events}};
                                break;
                            }
                            case Command::BACK: {
                                const EventBatch batch = simulator.step_back();
                                response = {{"id", id}, {"result", batch.events}};
                                break;
                            }
                            case Command::INPUT: {
                                const EventBatch batch = simulator.input(match[1].str());
                                response = {{"id", id}, {"result", batch.events}};
                                break;
                            }
                        }
                        break;
                    }

                    if (!matched)
                        throw api::invalid_request("Unknown simulator command: " + commandText);
                } catch (const api::ApiError& error) {
                    json problem = error.to_json();
                    attachChanges(problem);
                    response = {{"id", id}, {"error", std::move(problem)}};
                } catch (const std::exception& error) {
                    json problem = api::invalid_request(error.what()).to_json();
                    attachChanges(problem);
                    response = {{"id", id}, {"error", std::move(problem)}};
                } catch (...) {
                    json problem = api::internal_error().to_json();
                    attachChanges(problem);
                    response = {{"id", id}, {"error", std::move(problem)}};
                }
            }

            const std::string serialized = response.dump();
            ws.send(serialized);
            // A batch of instructions is hundreds of kilobytes: log its start only.
            std::cout << "[SENT]: " << serialized.substr(0, 300)
                      << (serialized.size() > 300 ? "... (" + std::to_string(serialized.size()) + " bytes)" : "")
                      << "\n\n\n";
        }
        std::cout << "WebSocket client disconnected :)" << std::endl;
    });
}

void Server::setup_language_ws() {
    this->WebSocket("/language", [](const httplib::Request&, httplib::ws::WebSocket& ws) {
        language::AssemblerLanguageSession session;
        std::string wireMessage;
        while (ws.read(wireMessage)) {
            std::vector<nlohmann::json> responses;
            try {
                const nlohmann::json message = nlohmann::json::parse(wireMessage);
                responses = session.handle(message);
            } catch (const nlohmann::json::parse_error&) {
                responses.push_back({{"jsonrpc", "2.0"}, {"id", nullptr},
                                     {"error", {{"code", -32700}, {"message", "Parse error"}}}});
            }
            for (const nlohmann::json& response : responses)
                ws.send(response.dump());
        }
    });
}
