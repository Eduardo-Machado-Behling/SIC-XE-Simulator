cmake_minimum_required(VERSION 3.20)

project(cpp_api)

# Optimised by default. With no build type a single-config generator builds with no optimisation at all,
# and the simulator then runs about twenty times slower. Pass -DCMAKE_BUILD_TYPE=Debug for a debug build.
get_property(SICXE_MULTI_CONFIG GLOBAL PROPERTY GENERATOR_IS_MULTI_CONFIG)
if(NOT SICXE_MULTI_CONFIG AND NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE RelWithDebInfo CACHE STRING "Build type (default: RelWithDebInfo)" FORCE)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include(FetchContent)

# ==================================================
# cpp-httplib configuration
# ==================================================

# Disable MinGW-incompatible non-blocking DNS API.
set(
    HTTPLIB_USE_NON_BLOCKING_GETADDRINFO
    OFF
    CACHE BOOL
    "Disable non-blocking getaddrinfo"
    FORCE
)

# Optional: simplify dependencies for now.
set(
    HTTPLIB_REQUIRE_OPENSSL
    OFF
    CACHE BOOL
    ""
    FORCE
)

set(
    HTTPLIB_REQUIRE_ZLIB
    OFF
    CACHE BOOL
    ""
    FORCE
)

set(
    HTTPLIB_REQUIRE_BROTLI
    OFF
    CACHE BOOL
    ""
    FORCE
)

set(
    HTTPLIB_REQUIRE_ZSTD
    OFF
    CACHE BOOL
    ""
    FORCE
)

FetchContent_Declare(
    httplib
    GIT_REPOSITORY https://github.com/yhirose/cpp-httplib.git
    GIT_TAG v0.50.0
)

FetchContent_MakeAvailable(httplib)

# ==================================================
# nlohmann/json
# ==================================================

FetchContent_Declare(
    json
    GIT_REPOSITORY https://github.com/nlohmann/json.git
    GIT_TAG v3.12.0
)

FetchContent_MakeAvailable(json)

include(CTest)

# ==================================================
# Architecture DLLs
# ==================================================

set(CMAKE_INCLUDE_DIRECTORIES
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

#FIXME: This is fucked up, I need MemoryAccessor code in dlls
set(SHARED_SOURCES
    ${CMAKE_SOURCE_DIR}/src/memory/Memory.cpp
    ${CMAKE_SOURCE_DIR}/src/memory/MemoryAccessor.cpp
    ${CMAKE_SOURCE_DIR}/src/memory/Registers.cpp
    ${CMAKE_SOURCE_DIR}/src/memory/RegisterAccessor.cpp
)

file(GLOB EVENTS_SOURCES CONFIGURE_DEPENDS
    "${CMAKE_SOURCE_DIR}/src/architecture/events/*.cpp"
)

list(APPEND SHARED_SOURCES ${EVENTS_SOURCES})



file(GLOB LIB_DIRS LIST_DIRECTORIES true
    "${CMAKE_CURRENT_SOURCE_DIR}/lib/*"
)

function(configure_architecture TARGET)
    set_target_properties(${TARGET} PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY
            "${CMAKE_SOURCE_DIR}/bin/archs"

        LIBRARY_OUTPUT_DIRECTORY
            "${CMAKE_SOURCE_DIR}/bin/archs"

        ARCHIVE_OUTPUT_DIRECTORY
            "${CMAKE_SOURCE_DIR}/bin/archs"

        PREFIX ""
    )
endfunction()

foreach(LIB_DIR ${LIB_DIRS})
    if(IS_DIRECTORY "${LIB_DIR}" AND EXISTS "${LIB_DIR}/CMakeLists.txt")
        add_subdirectory("${LIB_DIR}")
    endif()
endforeach()

add_library(sicxe_language_server STATIC
    "${CMAKE_CURRENT_SOURCE_DIR}/src/language/LanguageServer.cpp"
)
target_include_directories(sicxe_language_server PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)
target_link_libraries(sicxe_language_server
    PUBLIC sicxe_assembler nlohmann_json::nlohmann_json
)

option(ENABLE_ASAN "Enable AddressSanitizer" OFF)

# ==================================================
# API executable
# ==================================================

file(GLOB_RECURSE API_SOURCES
    CONFIGURE_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/src/*.cpp"
)

list(FILTER API_SOURCES EXCLUDE REGEX "/src/language/LanguageServer\\.cpp$")

add_executable(
    api
    ${API_SOURCES}
)

if(ENABLE_ASAN)
    target_compile_options(api PRIVATE
        -fsanitize=address
        -fno-omit-frame-pointer
    )

    target_link_options(api PRIVATE
        -fsanitize=address
    )
endif()



target_include_directories(
    api
    PRIVATE
        ${CMAKE_SOURCE_DIR}/include
)

target_link_libraries(
    api
    PRIVATE
        httplib::httplib
        nlohmann_json::nlohmann_json
        sicxe_language_server
)

# Every editor tab holds two WebSockets, each one a pool thread for its whole life;
# the default cap (32 on small machines) stalls the server at about 16 tabs.
# A backlog of 5 (the default) refuses bursts of connections on Windows.
target_compile_definitions(api PRIVATE CPPHTTPLIB_THREAD_POOL_MAX_COUNT=256 CPPHTTPLIB_LISTEN_BACKLOG=128)

if(BUILD_TESTING)
    add_executable(sicxe_language_server_tests
        "${CMAKE_CURRENT_SOURCE_DIR}/tests/language_server_tests.cpp"
    )
    target_link_libraries(sicxe_language_server_tests
        PRIVATE sicxe_language_server
    )
    # The macro demo program of the macro processor spec, section 7.
    target_compile_definitions(sicxe_language_server_tests PRIVATE
        SICXE_DEMO_ASM="${CMAKE_CURRENT_SOURCE_DIR}/lib/sic-xe/test/data/macro_demo.asm"
    )
    add_test(NAME language-server.protocol-and-features COMMAND sicxe_language_server_tests)
endif()


set_target_properties(api PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY
        "${CMAKE_SOURCE_DIR}/bin"

    LIBRARY_OUTPUT_DIRECTORY
        "${CMAKE_SOURCE_DIR}/bin"

    ARCHIVE_OUTPUT_DIRECTORY
        "${CMAKE_SOURCE_DIR}/bin"

    PREFIX ""
)
