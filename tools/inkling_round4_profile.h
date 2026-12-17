// Included by the b12859 MTMD CLI after eval_message and generate_response.
#pragma once

#include "ggml-backend.h"
#include <nlohmann/json.hpp>
#include <array>
#include <charconv>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string_view>

using routing_json = nlohmann::ordered_json;

struct inkling_routing_profile {
    static constexpr int layers = 24;
    static constexpr int experts = 128;
    static constexpr int topk = 8;
    static constexpr int core_start = 6, core_width = 12, passes = 3;
    static constexpr int slots = layers + (passes - 1) * core_width;
    enum phase { context, answer, generated, disabled };

    struct layer_stats {
        std::array<uint64_t, experts> count{};
        std::array<double, experts> mass{};
        std::array<double, experts> reap{};
        uint64_t tokens = 0;
    };
    struct visit {
        std::vector<int32_t> ids;
        int64_t tokens = 0;
    };

    std::array<std::array<layer_stats, layers>, 3> stats{};
    std::array<visit, slots> visits;
    std::vector<uint8_t> bytes;
    phase active = disabled;
    bool reap = false;
    uint64_t reads = 0;

    template<class T>
    T cell(size_t offset) const {
        T value;
        if (offset + sizeof(T) > bytes.size()) {
            throw std::runtime_error("Routing tensor index exceeds the backend buffer");
        }
        std::memcpy(&value, bytes.data() + offset, sizeof(T));
        return value;
    }

    static bool callback(ggml_tensor * tensor, bool ask, void * user) {
        auto & profile = *static_cast<inkling_routing_profile *>(user);
        if (profile.active == disabled) {
            return false;
        }
        const std::string_view name = ggml_get_name(tensor);
        const auto dash = name.rfind('-');
        if (dash == std::string_view::npos) {
            return false;
        }
        const auto op = name.substr(0, dash);
        const bool ids = op == "ffn_moe_topk";
        const bool weights = op == "ffn_moe_weights_norm";
        const bool output = profile.reap && op == "ffn_moe_weighted";
        if (!ids && !weights && !output) {
            return false;
        }
        int slot = 0;
        const char * end = name.data() + name.size();
        const auto suffix = std::from_chars(name.data() + dash + 1, end, slot);
        // The allocator also names its derived views after the producer.
        if (suffix.ec != std::errc{} || suffix.ptr != end) {
            return false;
        }
        if (ask) {
            return true;
        }

        if (slot < 0 || slot >= slots || !tensor->buffer) {
            throw std::runtime_error("Unexpected Inkling MoE tensor layer or buffer");
        }
        const int layer = slot < layers ? slot : core_start + (slot - layers) % core_width;
        auto & current = profile.visits.at(slot);
        auto & result = profile.stats.at(profile.active).at(layer);
        profile.bytes.resize(ggml_nbytes(tensor));
        ggml_backend_tensor_get(tensor, profile.bytes.data(), 0, profile.bytes.size());
        ++profile.reads;
        if (ids) {
            if (tensor->type != GGML_TYPE_I32 || tensor->ne[0] != topk || tensor->ne[2] != 1) {
                throw std::runtime_error("Unexpected Inkling expert ID tensor");
            }
            current.tokens = tensor->ne[1];
            current.ids.resize(current.tokens * topk);
            for (int64_t t = 0; t < current.tokens; ++t) {
                for (int k = 0; k < topk; ++k) {
                    auto id = profile.cell<int32_t>(t * tensor->nb[1] + k * tensor->nb[0]);
                    if (id < 0 || id >= experts) {
                        throw std::runtime_error("Routed expert ID outside the physical layer");
                    }
                    current.ids[t * topk + k] = id;
                }
            }
            return true;
        }

        if (tensor->type != GGML_TYPE_F32 || current.ids.empty()) {
            throw std::runtime_error("Inkling router callback did not observe float weights after top-k IDs");
        }
        if (weights) {
            const bool packed = tensor->ne[0] == topk && tensor->ne[1] == current.tokens && tensor->ne[2] == 1;
            const bool expanded = tensor->ne[0] == 1 && tensor->ne[1] == topk && tensor->ne[2] == current.tokens;
            if (!packed && !expanded) {
                throw std::runtime_error("Routing weights and IDs have different axes at " + std::string(name) +
                                         " with shape " + std::to_string(tensor->ne[0]) + "x" +
                                         std::to_string(tensor->ne[1]) + "x" + std::to_string(tensor->ne[2]) +
                                         ", expected 8 experts for " + std::to_string(current.tokens) + " tokens");
            }
            const size_t expert_stride = tensor->nb[expanded ? 1 : 0];
            const size_t token_stride = tensor->nb[expanded ? 2 : 1];
            for (int64_t t = 0; t < current.tokens; ++t) {
                double total = 0;
                for (int k = 0; k < topk; ++k) {
                    const int id = current.ids[t * topk + k];
                    const float weight = profile.cell<float>(t * token_stride + k * expert_stride);
                    if (!std::isfinite(weight) || weight < 0) {
                        throw std::runtime_error("Invalid weight in the Inkling router");
                    }
                    result.mass[id] += weight;
                    ++result.count[id];
                    total += weight;
                }
                if (std::abs(total - 1.0) > 0.001) {
                    throw std::runtime_error("Selected Inkling router weights do not sum to one");
                }
            }
            result.tokens += current.tokens;
        } else {
            if (tensor->ne[1] != topk || tensor->ne[2] != current.tokens) {
                throw std::runtime_error("Expert output and router IDs have different axes at " + std::string(name) +
                                         " with shape " + std::to_string(tensor->ne[0]) + "x" +
                                         std::to_string(tensor->ne[1]) + "x" + std::to_string(tensor->ne[2]) +
                                         ", expected 8 experts for " + std::to_string(current.tokens) + " tokens");
            }
            for (int64_t t = 0; t < current.tokens; ++t) {
                for (int k = 0; k < topk; ++k) {
                    double norm_sq = 0;
                    for (int64_t h = 0; h < tensor->ne[0]; ++h) {
                        const float value = profile.cell<float>(t * tensor->nb[2] + k * tensor->nb[1] + h * tensor->nb[0]);
                        norm_sq += static_cast<double>(value) * value;
                    }
                    result.reap[current.ids[t * topk + k]] += std::sqrt(norm_sq);
                }
            }
        }
        return true;
    }

    routing_json snapshot() const {
        routing_json phases = routing_json::object();
        const std::array names{"context", "answer", "generated"};
        for (size_t p = 0; p < stats.size(); ++p) {
            const auto & values = stats[p];
            if (!values[0].tokens) {
                continue;
            }
            routing_json rows = routing_json::array();
            for (int layer = 0; layer < layers; ++layer) {
                const auto & entry = values[layer];
                if (entry.tokens != values[0].tokens * (layer >= core_start && layer < core_start + core_width ? passes : 1)) {
                    throw std::runtime_error("Router visits do not match Inkling's physical-layer reuse");
                }
                routing_json row{{"tokens", entry.tokens}, {"count", entry.count}, {"mass", entry.mass}};
                if (reap) {
                    row["reap"] = entry.reap;
                }
                rows.push_back(std::move(row));
            }
            phases[names[p]] = std::move(rows);
        }
        return phases;
    }
};

static common_chat_templates_inputs round4_calibration_inputs(const routing_json & row, bool gen) {
    common_chat_templates_inputs input;
    input.use_jinja = true;
    input.add_generation_prompt = gen;
    for (const auto & message : row.at("messages")) {
        common_chat_msg msg;
        msg.role = message.at("role").get<std::string>();
        const auto & content = message.at("content");
        if (content.is_string()) {
            msg.content = content.get<std::string>();
        } else {
            for (const auto & part : content) {
                if (part.at("type") == "image") {
                    msg.content_parts.push_back({"media_marker", mtmd_default_marker(), ""});
                } else {
                    msg.content_parts.push_back({"text", part.at("text").get<std::string>(), ""});
                }
            }
        }
        input.messages.push_back(std::move(msg));
    }
    if (!gen) {
        common_chat_msg response;
        response.role = "assistant";
        response.content = row.at("answer").get<std::string>();
        input.messages.push_back(std::move(response));
    } else {
        input.json_schema = row.at("responseFormat").at("json_schema").at("schema").dump();
    }
    const auto effort = row.at("effort");
    input.chat_template_kwargs["reasoning_effort"] = effort.dump();
    return input;
}

static size_t reasoning_bytes(const std::string & response) {
    constexpr std::string_view begin = "<|content_thinking|>";
    constexpr std::string_view end = "<|end_message|>";
    size_t size = 0;
    for (size_t pos = response.find(begin); pos != std::string::npos; pos = response.find(begin, pos)) {
        const size_t body = pos + begin.size();
        const size_t stop = response.find(end, body);
        pos = stop == std::string::npos ? response.size() : stop + end.size();
        size += (stop == std::string::npos ? response.size() : stop) - body;
    }
    return size;
}

static int round4_calibrate(mtmd_cli_context & ctx, inkling_routing_profile & profile,
                            const common_params_sampling & sampling, const char * manifest) {
    const char * filename = std::getenv("INKLING_ROUTING_OUTPUT");
    if (!filename) {
        throw std::runtime_error("INKLING_ROUTING_OUTPUT is required with a routing manifest");
    }
    std::ifstream rows(manifest);
    std::ofstream result(filename, std::ios::app);
    if (!rows || !result) {
        throw std::runtime_error("Cannot open Inkling routing inputs or output");
    }
    profile.reap = std::getenv("INKLING_ROUTING_REAP") != nullptr;
    const char * stop_file = std::getenv("INKLING_ROUTING_STOP");
    std::string line;
    while (std::getline(rows, line) && !g_is_interrupted) {
        if (stop_file && std::filesystem::exists(stop_file)) {
            return 130;
        }
        const routing_json row = routing_json::parse(line);
        profile.stats = {};
        profile.reads = 0;
        llama_memory_clear(llama_get_memory(ctx.lctx), false);
        common_sampler_reset(ctx.smpl);
        ctx.n_past = 0;
        ctx.chat_history.clear();
        const std::string with_answer =
            common_chat_templates_apply(ctx.tmpls.get(), round4_calibration_inputs(row, false)).prompt.str();
        const std::string target = row.at("answer").get<std::string>();
        const size_t body = with_answer.rfind(target);
        if (body == std::string::npos || body == 0) {
            throw std::runtime_error("Could not locate the teacher answer in the rendered template");
        }
        const auto load_images = [&]() {
            for (const auto & msg : row.at("messages")) {
                const auto & parts = msg.at("content");
                if (!parts.is_array()) {
                    continue;
                }
                for (const auto & part : parts) {
                    if (part.at("type") == "image" && !ctx.load_media(part.at("path").get<std::string>())) {
                        throw std::runtime_error("Could not load a calibration image");
                    }
                }
            }
        };
        load_images();
        profile.active = inkling_routing_profile::context;
        if (eval_formatted(ctx, with_answer.substr(0, body), true)) {
            return 1;
        }
        profile.active = inkling_routing_profile::answer;
        if (eval_formatted(ctx, with_answer.substr(body), false)) {
            return 1;
        }
        size_t decoded_reasoning_bytes = 0;
        if (row.at("generate").get<bool>()) {
            profile.active = inkling_routing_profile::disabled;
            llama_memory_clear(llama_get_memory(ctx.lctx), false);
            ctx.n_past = 0;
            load_images();
            const common_chat_session session(ctx.tmpls.get(), ctx.vocab, round4_calibration_inputs(row, true));
            if (eval_formatted(ctx, session.prompt().str(), true)) {
                return 1;
            }
            auto options = sampling;
            session.apply_sampling(options);
            const std::unique_ptr<common_sampler, decltype(&common_sampler_free)> sampler(
                common_sampler_init(ctx.model, options), common_sampler_free);
            if (!sampler) {
                throw std::runtime_error("Cannot create the calibration sampler");
            }
            auto * previous_sampler = ctx.smpl;
            ctx.smpl = sampler.get();
            profile.active = inkling_routing_profile::generated;
            g_is_generating = true;
            int status;
            try {
                status = generate_response(ctx, 6000);
            } catch (...) {
                ctx.smpl = previous_sampler;
                throw;
            }
            ctx.smpl = previous_sampler;
            g_is_generating = false;
            if (status) {
                return 1;
            }
            decoded_reasoning_bytes = reasoning_bytes(ctx.chat_history.back().content);
        }
        profile.active = inkling_routing_profile::disabled;
        if (g_is_interrupted) {
            return 130;
        }
        auto phases = profile.snapshot();
        if (!phases.contains("context") || !phases.contains("answer")) {
            throw std::runtime_error("No routing observations for a required calibration phase");
        }
        result << routing_json{{"id", row.at("id")}, {"reads", profile.reads},
                               {"reasoningBytes", decoded_reasoning_bytes}, {"phases", phases}}.dump() << '\n';
        result.flush();
        if (!result) {
            throw std::runtime_error("Could not checkpoint Inkling routing statistics");
        }
        LOG_INF("routing checkpoint %s (%" PRIu64 " tensors)\n", row.at("id").get<std::string>().c_str(), profile.reads);
    }
    return g_is_interrupted ? 130 : 0;
}
