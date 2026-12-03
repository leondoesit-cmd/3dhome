"""Apply the round-four routing profiler to a b12859 llama.cpp checkout."""

import argparse
from pathlib import Path
import shutil


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f'Unexpected b12859 source near {old[:100]!r}')
    return source.replace(old, new, 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('llama', type=Path)
    args = parser.parse_args()
    cli = args.llama / 'tools/mtmd/mtmd-cli.cpp'
    header = 'inkling_round4_profile.h'
    source = cli.read_text(encoding='utf-8')
    if header not in source:
        start = '''static int eval_message(mtmd_cli_context & ctx, common_chat_msg & msg) {
    inject_test_response_marker();

    bool add_bos = ctx.chat_history.empty();
    auto formatted_chat = chat_add_and_format(ctx, msg);
    LOG_DBG("formatted_chat.prompt: %s\\n", formatted_chat.c_str());

    if (g_is_interrupted) return 0;'''
        source = replace_once(source, start, '''static int eval_formatted(mtmd_cli_context & ctx, const std::string & formatted_chat, bool add_bos) {
    if (g_is_interrupted) return 0;''')
        before_main = 'int main(int argc, char ** argv) {'
        source = replace_once(source, before_main, '''static int eval_message(mtmd_cli_context & ctx, common_chat_msg & msg) {
    inject_test_response_marker();
    const bool add_bos = ctx.chat_history.empty();
    auto formatted_chat = chat_add_and_format(ctx, msg);
    LOG_DBG("formatted_chat.prompt: %s\\n", formatted_chat.c_str());
    return eval_formatted(ctx, formatted_chat, add_bos);
}

#include "inkling_round4_profile.h"

''' + before_main)
        before_ctx = '    mtmd_cli_context ctx(params);'
        source = replace_once(source, before_ctx, '''    inkling_routing_profile profile;
    const char * manifest = std::getenv("INKLING_ROUTING_MANIFEST");
    if (manifest) {
        params.cb_eval = inkling_routing_profile::callback;
        params.cb_eval_user_data = &profile;
        params.warmup = false;
    }
''' + before_ctx)
        before_chat = '    // realtime transcription models (no chat) transcribe while they listen, the others answer after the audio'
        source = replace_once(source, before_chat, '''    if (manifest) {
        try {
            return round4_calibrate(ctx, profile, params.sampling, manifest);
        } catch (const std::exception & failure) {
            LOG_ERR("Inkling routing: %s\\n", failure.what());
            return 1;
        }
    }

''' + before_chat)
    old_call = 'round4_calibrate(ctx, profile, manifest)'
    if old_call in source:
        source = replace_once(source, old_call, 'round4_calibrate(ctx, profile, params.sampling, manifest)')
    cli.write_text(source, encoding='utf-8', newline='\n')
    shutil.copy2(Path(__file__).with_name(header), cli.with_name(header))


if __name__ == '__main__':
    main()
