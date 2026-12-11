get_filename_component(LIB_NAME
    ${CMAKE_CURRENT_SOURCE_DIR}
    NAME
)

file(GLOB_RECURSE SOURCES
    CONFIGURE_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/src/*.cpp"
)

set(ASSEMBLER_SOURCES
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/assembler.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/expression.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/isa.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/linker.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/loader.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/macro_processor.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/macro_remap.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/macro_text.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/object_text.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/Assembler/parser.cpp"
)

list(FILTER SOURCES EXCLUDE REGEX "/src/Assembler/.*\\.cpp$")

add_library(sicxe_assembler STATIC ${ASSEMBLER_SOURCES})
set_target_properties(sicxe_assembler PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_include_directories(sicxe_assembler PUBLIC
    ${CMAKE_SOURCE_DIR}/include
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

# Command line macro processor. It links the static assembler only.
add_executable(sicxe_macro tools/sicxe_macro.cpp)
target_link_libraries(sicxe_macro PRIVATE sicxe_assembler)
set_target_properties(sicxe_macro PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${CMAKE_SOURCE_DIR}/bin")

add_library(${LIB_NAME} SHARED
    ${SOURCES}
    ${SHARED_SOURCES}
)

target_include_directories(${LIB_NAME}
    PUBLIC
        ${CMAKE_SOURCE_DIR}/include
        ${CMAKE_CURRENT_SOURCE_DIR}/include
)

if(ENABLE_ASAN)
    target_compile_options(${LIB_NAME} PRIVATE
        -fsanitize=address
        -fno-omit-frame-pointer
    )

    target_link_options(${LIB_NAME} PRIVATE
        -fsanitize=address
    )
endif()

target_link_libraries(${LIB_NAME}
    PRIVATE
        sicxe_assembler
        nlohmann_json::nlohmann_json
)

configure_architecture(${LIB_NAME})

if(BUILD_TESTING)
    enable_testing()

    file(GLOB_RECURSE TEST_SOURCES
        CONFIGURE_DEPENDS
        "${CMAKE_CURRENT_SOURCE_DIR}/test/*.cpp"
    )

    list(FILTER TEST_SOURCES EXCLUDE REGEX "/demo\\.cpp$")
    # The macro processor has its own test runner (sicxe_macro_tests).
    list(FILTER TEST_SOURCES EXCLUDE REGEX "/test_macro_processor\\.cpp$")
    # So does SICXE::load_file (sicxe_load_tests).
    list(FILTER TEST_SOURCES EXCLUDE REGEX "/test_load\\.cpp$")
    # And the linker pipeline (sicxe_linker_tests).
    list(FILTER TEST_SOURCES EXCLUDE REGEX "/test_linker\\.cpp$")

    message(STATUS
        "${LIB_NAME}: found ${TEST_SOURCES}"
    )

    if(TEST_SOURCES)
        set(TEST_TARGET "${LIB_NAME}_tests")

        # Compile the assembler into the test runner. Its implementation is
        # part of the architecture DLL too, but it is not exported as DLL API.
        add_executable(${TEST_TARGET}
            ${TEST_SOURCES}
        )

        target_link_libraries(${TEST_TARGET}
            PRIVATE ${LIB_NAME} sicxe_assembler
        )
        target_compile_definitions(${TEST_TARGET} PRIVATE
            SICXE_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/test/data"
        )

        function(add_sicxe_test CASE_NAME DESCRIPTION)
            add_test(
                NAME "sicxe.${DESCRIPTION}"
                COMMAND ${TEST_TARGET} "${CASE_NAME}"
            )
        endfunction()

        # Macro processor tests: own executable, linked against the static assembler only.
        add_executable(sicxe_macro_tests
            "${CMAKE_CURRENT_SOURCE_DIR}/test/test_macro_processor.cpp"
        )
        target_link_libraries(sicxe_macro_tests PRIVATE sicxe_assembler)
        # The demo program of spec section 7.
        target_compile_definitions(sicxe_macro_tests PRIVATE
            SICXE_DEMO_ASM="${CMAKE_CURRENT_SOURCE_DIR}/test/data/macro_demo.asm"
        )

        function(add_sicxe_macro_test CASE_NAME DESCRIPTION)
            add_test(
                NAME "sicxe.macro.${DESCRIPTION}"
                COMMAND sicxe_macro_tests "${CASE_NAME}"
            )
        endfunction()

        # Linker pipeline tests: own executable, linked against the static assembler only.
        add_executable(sicxe_linker_tests
            "${CMAKE_CURRENT_SOURCE_DIR}/test/test_linker.cpp"
        )
        target_link_libraries(sicxe_linker_tests PRIVATE sicxe_assembler)
        target_compile_definitions(sicxe_linker_tests PRIVATE
            SICXE_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/test/data"
        )

        function(add_sicxe_linker_test CASE_NAME DESCRIPTION)
            add_test(
                NAME "sicxe.linker.${DESCRIPTION}"
                COMMAND sicxe_linker_tests "${CASE_NAME}"
            )
        endfunction()

        add_sicxe_linker_test(render_records_and_annotations "object-text.records-and-annotations")
        add_sicxe_linker_test(render_bands_follow_origins "object-text.bands-follow-origins")
        add_sicxe_linker_test(render_section_without_transfer "object-text.no-transfer")
        add_sicxe_linker_test(beck_fig3_8_link "beck-fig-3-8-link")
        add_sicxe_linker_test(pass2_trace_shows_before_after "trace-before-after")
        add_sicxe_linker_test(net_relocation_cancels "net-relocation-cancels")
        add_sicxe_linker_test(net_relocation_invalid "net-relocation-invalid")
        add_sicxe_linker_test(entry_count "entry-count")
        add_sicxe_linker_test(end_operand_outside_entry "end-operand-outside-entry")
        add_sicxe_linker_test(duplicate_external "duplicate-external")
        add_sicxe_linker_test(undefined_external "undefined-external")
        add_sicxe_linker_test(nonzero_start_multifile "nonzero-start-multifile")
        add_sicxe_linker_test(fixed_field_at_nonzero_csaddr "fixed-field-at-nonzero-csaddr")
        add_sicxe_linker_test(sic_files_cannot_link "sic-files-cannot-link")
        add_sicxe_linker_test(beck_fig3_10a_memory "loader.beck-fig-3-10a-memory")
        add_sicxe_linker_test(load_at_zero_is_identity "loader.load-at-zero-is-identity")
        add_sicxe_linker_test(program_must_fit "loader.program-must-fit")
        add_sicxe_linker_test(relocated_field_overflow "loader.field-overflow")
        add_sicxe_linker_test(absolute_program_with_load_address "loader.absolute-program")
        add_sicxe_linker_test(source_map_is_absolute_and_per_file "loader.source-map")
        add_sicxe_linker_test(fixed_field_with_load_address "loader.fixed-field")
        add_sicxe_linker_test(pc_relative_absolute_target_is_fixed "review.pc-relative-absolute-target")
        add_sicxe_linker_test(base_relative_mixing_absolute_and_relative_is_fixed "review.base-relative-mixed")
        add_sicxe_linker_test(relocator_matches_relocating_loader "relocator.matches-relocating-loader")
        add_sicxe_linker_test(relocator_at_zero_is_link_only "relocator.at-zero-is-link-only")
        add_sicxe_linker_test(relocator_rejects_absolute_program "relocator.rejects-absolute-program")
        add_sicxe_linker_test(relocator_object_text_has_no_m_records "relocator.object-text-has-no-m-records")

        add_sicxe_macro_test(identity_for_source_without_macros "identity.source-without-macros")
        add_sicxe_macro_test(identity_preserves_crlf "identity.preserves-crlf")
        add_sicxe_macro_test(exercise1_definition_table "definition.exercise-1-table")
        add_sicxe_macro_test(figure_4_10_nested_formals "definition.figure-4-10-nested-formals")
        add_sicxe_macro_test(prototype_shapes "definition.prototype-shapes")
        add_sicxe_macro_test(literal_immediate_in_body_is_not_a_parameter "definition.literal-immediate-is-not-a-parameter")
        add_sicxe_macro_test(body_markers_skip_quotes_comments_and_registers "definition.body-markers")
        add_sicxe_macro_test(nested_prototype_substitutes_outer_formals "definition.nested-prototype-outer-formals")
        add_sicxe_macro_test(lowercase_keywords "definition.lowercase-keywords")
        add_sicxe_macro_test(redefinition_keeps_old_inactive "definition.redefinition-keeps-old-inactive")
        add_sicxe_macro_test(definitions_are_removed_from_output "definition.removed-from-output")
        add_sicxe_macro_test(definition_errors "definition.errors")
        add_sicxe_macro_test(exercise1_seventeenth_expansion "expansion.exercise-1-seventeenth")
        add_sicxe_macro_test(keyword_defaults_and_dot_marker "expansion.keyword-defaults-and-dot-marker")
        add_sicxe_macro_test(mixed_positional_and_keyword "expansion.mixed-positional-and-keyword")
        add_sicxe_macro_test(empty_actual "expansion.empty-actual")
        add_sicxe_macro_test(label_without_label_formal_becomes_equ "expansion.label-becomes-equ")
        add_sicxe_macro_test(quotes_comments_and_registers_untouched "expansion.quotes-comments-registers-untouched")
        add_sicxe_macro_test(literal_immediate_survives_expansion "expansion.literal-immediate-survives")
        add_sicxe_macro_test(concatenation_prefix "expansion.concatenation-prefix")
        add_sicxe_macro_test(concatenation_suffix "expansion.concatenation-suffix")
        add_sicxe_macro_test(concatenation_arrow_elsewhere_is_text "expansion.concatenation-arrow-elsewhere")
        add_sicxe_macro_test(case_insensitive_call "expansion.case-insensitive-call")
        add_sicxe_macro_test(crlf_expansion "expansion.crlf")
        add_sicxe_macro_test(call_errors "expansion.call-errors")
        add_sicxe_macro_test(line_map_kinds "expansion.line-map-kinds")
        add_sicxe_macro_test(comments_and_blank_lines_in_body "expansion.comments-and-blank-lines")
        add_sicxe_macro_test(exercise2_nested_definition_keywords "nested.exercise-2-keywords")
        add_sicxe_macro_test(concatenation_in_nested_definition "nested.concatenation")
        add_sicxe_macro_test(figure_4_12_outputs "nested.figure-4-12-outputs")
        add_sicxe_macro_test(figure_4_10_three_level_expansion "nested.figure-4-10-three-levels")
        add_sicxe_macro_test(scale_defines_multsc_and_divsc "nested.scale-defines-multsc-divsc")
        add_sicxe_macro_test(discr_nested_calls "nested.discr-calls")
        add_sicxe_macro_test(serial_in_nested_expansions "nested.serial")
        add_sicxe_macro_test(redefinition_inside_expansion "nested.redefinition")
        add_sicxe_macro_test(nested_crlf "nested.crlf")
        add_sicxe_macro_test(reparsed_prototype_closed_quote "nested.reparsed-prototype-closed-quote")
        add_sicxe_macro_test(reparsed_prototype_half_typed_quote "nested.reparsed-prototype-half-typed-quote")
        add_sicxe_macro_test(reparsed_prototype_half_typed_quote_one_argument "nested.reparsed-prototype-half-typed-quote-one-argument")
        add_sicxe_macro_test(reparsed_prototype_equals_actual "nested.reparsed-prototype-equals-actual")
        add_sicxe_macro_test(reparsed_prototype_lost_label "nested.reparsed-prototype-lost-label")
        add_sicxe_macro_test(reparsed_prototype_mcdefn_actual "nested.reparsed-prototype-mcdefn-actual")
        add_sicxe_macro_test(recursion_limit "limits.recursion")
        add_sicxe_macro_test(expansion_limit "limits.expansions")
        add_sicxe_macro_test(output_limit "limits.output")
        add_sicxe_macro_test(byte_limit_doubling_recursion "limits.bytes-doubling-recursion")
        add_sicxe_macro_test(byte_limit_total_output "limits.bytes-total-output")
        add_sicxe_macro_test(byte_limit_long_actual "limits.bytes-long-actual")
        add_sicxe_macro_test(byte_limit_lines_stored_in_a_definition "limits.bytes-lines-stored-in-a-definition")
        add_sicxe_macro_test(byte_limit_spares_legal_programs "limits.bytes-spare-legal-programs")
        add_sicxe_macro_test(stopped_marks_a_limit_stop "limits.stopped-flag")
        add_sicxe_macro_test(figure_4_12_trace "trace.figure-4-12")
        add_sicxe_macro_test(scale_level_sequence "trace.scale-level-sequence")
        add_sicxe_macro_test(trace_truncation "trace.truncation")
        add_sicxe_macro_test(trace_error_steps "trace.errors")
        add_sicxe_macro_test(trace_comment_before_prototype "trace.comment-before-prototype")
        add_sicxe_macro_test(trace_unclosed_definition_loses_targets "trace.unclosed-definition")
        add_sicxe_macro_test(trace_crlf_text "trace.crlf")
        add_sicxe_macro_test(assembler_error_in_expansion_maps_to_call "remap.error-in-expansion-maps-to-call")
        add_sicxe_macro_test(verbatim_error_keeps_column "remap.verbatim-error-keeps-column")
        add_sicxe_macro_test(remapped_message_line_numbers "remap.message-line-numbers")
        add_sicxe_macro_test(remapped_diagnostic_on_a_call_label_line "remap.call-label-line")
        add_sicxe_macro_test(remap_passes_through_lines_outside_the_output "remap.outside-output-passes-through")
        add_sicxe_macro_test(demo_program_expands_and_assembles "demo.expands-and-assembles")

        # Smoke test of the sicxe_macro command line tool.
        add_test(
            NAME sicxe.macro.cli-smoke
            COMMAND ${CMAKE_COMMAND}
                -DCLI=$<TARGET_FILE:sicxe_macro>
                -DDEMO=${CMAKE_CURRENT_SOURCE_DIR}/test/data/macro_demo.asm
                -DWORK=${CMAKE_CURRENT_BINARY_DIR}/cli-smoke
                -P ${CMAKE_CURRENT_SOURCE_DIR}/tools/cli_smoke.cmake
        )

        # SICXE::load_file tests. They compile the architecture's sources instead of
        # linking the DLL, which exports only create_arch/destroy_arch on Windows.
        set(LOAD_TEST_SOURCES ${SOURCES})
        list(FILTER LOAD_TEST_SOURCES EXCLUDE REGEX "/src/main\\.cpp$")
        add_executable(sicxe_load_tests
            "${CMAKE_CURRENT_SOURCE_DIR}/test/test_load.cpp"
            ${LOAD_TEST_SOURCES}
            ${SHARED_SOURCES}
        )
        target_link_libraries(sicxe_load_tests PRIVATE sicxe_assembler nlohmann_json::nlohmann_json)

        function(add_sicxe_load_test CASE_NAME DESCRIPTION)
            add_test(
                NAME "sicxe.load.${DESCRIPTION}"
                COMMAND sicxe_load_tests "${CASE_NAME}"
            )
        endfunction()

        add_sicxe_load_test(latin1_comment_still_reports_macros "latin1-comment-still-reports-macros")
        add_sicxe_load_test(macro_report_replaces_invalid_utf8 "macro-report-replaces-invalid-utf8")
        add_sicxe_load_test(lda_addressing_modes "lda-addressing-modes")
        add_sicxe_load_test(instruction_table_matches_cpu "instruction-table-matches-cpu")
        add_sicxe_load_test(single_file_load_is_unchanged "multi-file.single-file-unchanged")
        add_sicxe_load_test(two_files_load_at_address "multi-file.two-files-at-address")
        add_sicxe_load_test(symbols_are_relocated_and_constants_are_not "multi-file.symbols-relocated")
        add_sicxe_load_test(reset_after_relocated_load "multi-file.reset-after-relocated-load")
        add_sicxe_load_test(fetch_reports_source_file "multi-file.fetch-source-file")
        add_sicxe_load_test(link_error_leaves_memory_untouched "multi-file.link-error-leaves-memory")
        add_sicxe_load_test(hex_dump_cannot_be_linked "multi-file.hex-dump-cannot-be-linked")
        add_sicxe_load_test(step_count_stops_at_halt "step-count.stops-at-halt")
        add_sicxe_load_test(step_count_runs_exactly_n "step-count.runs-exactly-n")
        add_sicxe_load_test(rd_without_input_waits_without_executing "rd-waits-without-executing")
        add_sicxe_load_test(echo_writes_input_to_device_05 "echo-writes-input-to-device-05")
        add_sicxe_load_test(unknown_device_is_an_error "unknown-device-is-an-error")
        add_sicxe_load_test(reset_discards_pending_input "reset-discards-pending-input")
        add_sicxe_load_test(device_direction_is_checked "device-direction-is-checked")
        add_sicxe_load_test(rd_and_wd_use_the_rightmost_byte_of_a "rd-wd-rightmost-byte")
        add_sicxe_load_test(latch_rd_returns_the_latest_value_without_waiting "device.latch-rd-never-waits")
        add_sicxe_load_test(latch_td_is_ready_and_wd_stores_the_rightmost_byte "device.latch-wd-td")
        add_sicxe_load_test(clock_reads_zero_is_ready_and_ignores_writes "device.clock")
        add_sicxe_load_test(unattached_device_keeps_its_error_and_detach_restores_it "device.unattached-keeps-error")
        add_sicxe_load_test(device_commands_report_their_errors "device.errors")
        add_sicxe_load_test(load_and_clear_detach_devices_but_reset_keeps_them "device.load-clear-reset")
        add_sicxe_load_test(step_back_restores_registers_and_memory "step-back.restores-registers-and-memory")
        add_sicxe_load_test(step_back_from_halt_runs_halt_again "step-back.from-halt-runs-halt-again")
        add_sicxe_load_test(step_back_jump_restores_original_pc "step-back.jump-restores-original-pc")
        add_sicxe_load_test(step_back_over_rd_puts_input_back "step-back.over-rd-puts-input-back")
        add_sicxe_load_test(step_back_at_floor_after_reset "step-back.at-floor-after-reset")
        add_sicxe_load_test(step_back_over_a_waiting_rd_undoes_the_instruction_before_it "step-back.over-waiting-rd")
        add_sicxe_load_test(breakpoint_clear_keeps_specs_for_the_next_load "breakpoints.clear-keeps-specs")
        add_sicxe_load_test(sw_after_load_is_supervisor_masked "sw-after-load-is-supervisor-masked")
        add_sicxe_load_test(cc_lives_in_bits_6_7 "cc-lives-in-bits-6-7")
        add_sicxe_load_test(cc_branches_still_work "cc-branches-still-work")
        add_sicxe_load_test(internal_registers_exist "internal-registers-exist")
        add_sicxe_load_test(privileged_instructions_are_flagged "internal-privileged-flags")
        add_sicxe_load_test(svc_enters_and_lps_returns "interrupts.svc-enters-and-lps-returns")
        add_sicxe_load_test(svc_masked_stays_pending "interrupts.svc-masked-stays-pending")
        add_sicxe_load_test(privileged_in_user_mode "interrupts.privileged-in-user-mode")
        add_sicxe_load_test(illegal_opcode_saves_its_own_address "interrupts.illegal-opcode-saves-its-own-address")
        add_sicxe_load_test(division_by_zero_code_04 "interrupts.division-by-zero-code-04")
        add_sicxe_load_test(two_io_channels_lowest_first "interrupts.two-io-channels-lowest-first")
        add_sicxe_load_test(timer_counts_instructions_with_base "interrupts.timer-counts-instructions-with-base")
        add_sicxe_load_test(timer_stops_while_idle "interrupts.timer-stops-while-idle")
        add_sicxe_load_test(nested_timer_inside_io_like_fig_6_6 "interrupts.nested-timer-inside-io-like-fig-6-6")
        add_sicxe_load_test(idle_wakes_on_io "interrupts.idle-wakes-on-io")
        add_sicxe_load_test(idle_with_io_masked_stops "interrupts.idle-with-io-masked-stops")
        add_sicxe_load_test(raise_io_reports_the_pending_set "interrupts.raise-io-reports-the-pending-set")
        add_sicxe_load_test(rd_that_empties_the_f1_queue_clears_channel_f "interrupts.rd-emptying-f1-clears-channel-f")
        add_sicxe_load_test(rd_that_leaves_input_keeps_channel_f "interrupts.rd-leaving-input-keeps-channel-f")
        add_sicxe_load_test(step_back_over_the_rd_that_cleared_channel_f_sets_it_again "interrupts.step-back-restores-channel-f")
        add_sicxe_load_test(step_back_undoes_entry_with_instruction "interrupts.step-back-undoes-entry-with-instruction")
        add_sicxe_load_test(step_back_keeps_external_signal "interrupts.step-back-keeps-external-signal")
        add_sicxe_load_test(step_back_over_a_signal_raised_before_the_instruction_keeps_it_undone "interrupts.step-back-signal-before-instruction")
        add_sicxe_load_test(breakpoint_on_handler_first_line "interrupts.breakpoint-on-handler-first-line")
        add_sicxe_load_test(single_step_takes_only_the_entry "interrupts.single-step-takes-only-the-entry")
        add_sicxe_load_test(history_is_bounded_by_the_undo_limit "undo-limit.history-is-bounded")
        add_sicxe_load_test(step_back_stops_at_the_undo_limit "undo-limit.step-back-stops-at-the-limit")
        add_sicxe_load_test(undo_limit_zero_disables_step_back "undo-limit.zero-disables-step-back")
        add_sicxe_load_test(trimming_keeps_the_events_after_the_cursor_and_the_global_positions "undo-limit.positions-stay-global")
        add_sicxe_load_test(lean_summary_equals_a_full_replay "lean.summary-equals-a-full-replay")
        add_sicxe_load_test(lean_summary_lists_the_events_the_ui_acts_on_and_the_last_preview "lean.listed-events-and-last-preview")
        add_sicxe_load_test(lean_summary_leaves_out_a_register_written_back_to_its_old_value "lean.only-changed-registers")
        add_sicxe_load_test(undoable_counts_the_instructions_step_back_can_still_undo "lean.undoable")
        add_sicxe_load_test(breakpoint_follows_load_address "breakpoints.follows-load-address")
        add_sicxe_load_test(breakpoint_line_without_instruction "breakpoints.line-without-instruction")
        add_sicxe_load_test(breakpoint_multi_line_spec_takes_lowest_address "breakpoints.multi-line-lowest-address")
        add_sicxe_load_test(breakpoint_at_batch_boundary "breakpoints.at-batch-boundary")
        add_sicxe_load_test(breakpoint_continue_runs_it_first "breakpoints.continue-runs-it-first")
        add_sicxe_load_test(breakpoint_stops_before_its_line "breakpoints.stops-before-its-line")

        add_sicxe_test(code_memory_is_sparse_and_merges "code-memory.sparse-segment-merging")
        add_sicxe_test(spec_example_style_program "assembly.example-program-encoding")
        add_sicxe_test(formats_1_and_2 "instructions.format-1-and-format-2-encoding")
        add_sicxe_test(all_format1_opcodes_match_the_sicxe_instruction_table "instructions.all-format-1-opcodes")
        add_sicxe_test(all_format2_operand_schemas_encode_registers_and_counts "instructions.all-format-2-operands")
        add_sicxe_test(all_memory_instruction_opcodes_match_the_sicxe_instruction_table "instructions.all-memory-opcodes")
        add_sicxe_test(simulator_halt_extension "instructions.halt-extension-encoding")
        add_sicxe_test(base_relative_and_direct "addressing.base-relative-and-direct")
        add_sicxe_test(pc_relative_boundaries "addressing.pc-relative-boundaries")
        add_sicxe_test(format4_and_immediate "addressing.format-4-and-immediate-values")
        add_sicxe_test(indirect_and_indexed_rules "addressing.indirect-and-indexed-rules")
        add_sicxe_test(data_directives_and_expressions "directives.data-and-expression-encoding")
        add_sicxe_test(case_insensitive_ok "parser.case-insensitive-source")
        add_sicxe_test(org_creates_second_segment "directives.org-sparse-memory-segments")
        add_sicxe_test(start_end_and_reservations_produce_loadable_sparse_image "image.start-entry-and-reserved-gaps")
        add_sicxe_test(sic_mode "modes.sic-compatibility")
        add_sicxe_test(diagnostics_reject_invalid_mnemonics_and_operands "diagnostics.mnemonics-and-operands")
        add_sicxe_test(diagnostics_validate_registers_and_format_rules "diagnostics.registers-and-formats")
        add_sicxe_test(diagnostics_report_symbol_and_directive_errors "diagnostics.symbols-and-directives")
        add_sicxe_test(errors_throw_and_carry_diagnostics "diagnostics.exception-details")
        add_sicxe_test(entry_listing_and_warnings "metadata.entry-point-listing-and-warnings")
        add_sicxe_test(csect_starts_new_location_counter "sections.csect-new-location-counter")
        add_sicxe_test(same_local_name_in_two_sections "sections.same-local-name")
        add_sicxe_test(section_symbol_not_visible_in_other_section "sections.symbol-scope")
        add_sicxe_test(entry_marks_section "sections.entry-marks-section")
        add_sicxe_test(end_closes_file "sections.end-closes-file")
        add_sicxe_test(end_operand_resolves_in_first_section "sections.end-operand-first-section")
        add_sicxe_test(nonzero_start_with_csect "sections.nonzero-start-with-csect")
        add_sicxe_test(directive_names_as_labels "sections.directive-names-as-labels")
        add_sicxe_test(lowercase_section_directives "sections.lowercase-directives")
        add_sicxe_test(single_section_object_matches_info "sections.single-section-matches-info")
        add_sicxe_test(beck_fig2_17_records "external.beck-fig-2-17-records")
        add_sicxe_test(beck_fig2_15_literals_matches_fig2_17 "literals.beck-fig2-15")
        add_sicxe_test(literal_pool_at_end "literals.pool-at-end")
        add_sicxe_test(ltorg_places_pool_and_reuses_after "literals.ltorg-reuse")
        add_sicxe_test(literal_pool_per_control_section "literals.per-section")
        add_sicxe_test(format4_literal_gets_m_record "literals.format4-m-record")
        add_sicxe_test(literal_without_end "literals.without-end")
        add_sicxe_test(literal_errors "literals.errors")
        add_sicxe_test(extref_in_format3_suggests_plus "external.format3-suggests-plus")
        add_sicxe_test(extdef_of_undefined_symbol "external.extdef-of-undefined-symbol")
        add_sicxe_test(external_in_equ_base_and_products "external.only-in-addresses")
        add_sicxe_test(extdef_absolute_equ "external.absolute-extdef")
        add_sicxe_test(external_terms_and_local_relocation_make_mods "external.mod-records")
        add_sicxe_test(format3_direct_relocatable_is_fixed_field "external.fixed-field-lines")
        add_sicxe_test(sic_mode_rejects_sections "external.sic-mode-rejects-sections")
    endif()
endif()
