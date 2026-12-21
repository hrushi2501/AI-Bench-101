-- ============================================================================
-- Bench 101 Seed 02: Providers, Pilot Models, Versions, Capabilities, Aliases, Cohorts & Harnesses
-- ============================================================================

INSERT INTO providers (slug, name, provider_type, website_url) VALUES
('openai', 'OpenAI', 'lab', 'https://openai.com'),
('anthropic', 'Anthropic', 'lab', 'https://anthropic.com'),
('google', 'Google DeepMind', 'lab', 'https://deepmind.google'),
('xai', 'xAI', 'lab', 'https://x.ai'),
('deepseek', 'DeepSeek', 'lab', 'https://deepseek.com'),
('alibaba-qwen', 'Alibaba Qwen', 'lab', 'https://qwen.ai'),
('meta', 'Meta', 'lab', 'https://ai.meta.com'),
('mistral', 'Mistral AI', 'lab', 'https://mistral.ai'),
('microsoft', 'Microsoft', 'lab', 'https://microsoft.com'),
('moonshot', 'Moonshot AI', 'lab', 'https://platform.kimi.ai'),
('zhipu', 'Z.ai', 'lab', 'https://docs.z.ai'),
('baai', 'BAAI', 'open_community', 'https://www.baai.ac.cn'),
('jina', 'Jina AI', 'hybrid', 'https://jina.ai'),
('liquidai', 'Liquid AI', 'lab', 'https://www.liquid.ai'),
('typesafe', 'TypeSafe', 'lab', 'https://typesafe.ai'),
('perplexity', 'Perplexity', 'lab', 'https://www.perplexity.ai'),
('cloudflare', 'Cloudflare', 'hybrid', 'https://www.cloudflare.com')
ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, website_url = EXCLUDED.website_url
WHERE ROW(providers.name, providers.website_url)
    IS DISTINCT FROM ROW(EXCLUDED.name, EXCLUDED.website_url);

-- Canonical Capabilities
INSERT INTO model_capabilities (slug, name, description) VALUES
('vision', 'Vision Input', 'Accepts image or video frames as input'),
('tool_calling', 'Function / Tool Calling', 'Supports structured tool invocation and schemas'),
('structured_json', 'Structured JSON Output', 'Supports schema-constrained JSON decoding'),
('reasoning_effort', 'Adaptive Reasoning Effort', 'Supports configurable thinking/reasoning effort levels'),
('local_16gb_ideal', '16 GB RAM Ideal Fit', 'Parameter-count screening band: total parameters <= 14.0B; confirm fit with deployment measurements'),
('local_16gb_borderline', '16 GB RAM Borderline Fit', 'Parameter-count screening band: total parameters > 14.0B and <= 15.0B; confirm fit with deployment measurements')
ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description
WHERE ROW(model_capabilities.name, model_capabilities.description)
    IS DISTINCT FROM ROW(EXCLUDED.name, EXCLUDED.description);

-- Pilot Frontier & Local 16 GB Models
INSERT INTO models (provider_id, primary_modality_id, slug, name, access_type, weights_license, api_commercial_allowed, lifecycle_status)
SELECT p.id, m.id, v.slug, v.name, v.access_type, v.weights_license, v.api_commercial, 'active'
FROM (VALUES
    ('openai', 'llms', 'gpt-5-4', 'GPT-5.4', 'api_closed', NULL, TRUE),
    ('openai', 'llms', 'gpt-6-2-astra', 'GPT-6.2 Astra', 'api_closed', NULL, TRUE),
    ('openai', 'llms', 'gpt-6-2-sol', 'GPT-6.2 Sol', 'api_closed', NULL, TRUE),
    ('anthropic', 'llms', 'claude-fable-5-2', 'Claude Fable 5.2', 'api_closed', NULL, TRUE),
    ('anthropic', 'llms', 'claude-opus-5-5', 'Claude Opus 5.5', 'api_closed', NULL, TRUE),
    ('anthropic', 'llms', 'claude-opus-4-8', 'Claude Opus 4.8', 'api_closed', NULL, TRUE),
    ('anthropic', 'llms', 'claude-opus-4-5', 'Claude Opus 4.5', 'api_closed', NULL, TRUE),
    ('anthropic', 'llms', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 'api_closed', NULL, TRUE),
    ('anthropic', 'llms', 'claude-sonnet-5', 'Claude Sonnet 5', 'api_closed', NULL, TRUE),
    ('anthropic', 'llms', 'claude-sonnet-4-5', 'Claude Sonnet 4.5', 'api_closed', NULL, TRUE),
    ('google', 'llms', 'gemini-3-1-pro', 'Gemini 3.1 Pro', 'api_closed', NULL, TRUE),
    ('google', 'llms', 'gemini-3-pro', 'Gemini 3 Pro', 'api_closed', NULL, TRUE),
    ('google', 'llms', 'gemini-4-neon', 'Gemini 4 Neon', 'api_closed', NULL, TRUE),
    ('google', 'llms', 'gemini-4-carbon', 'Gemini 4 Carbon', 'api_closed', NULL, TRUE),
    ('xai', 'llms', 'grok-4-7', 'Grok 4.7', 'api_closed', NULL, TRUE),
    ('xai', 'llms', 'grok-4-5', 'Grok 4.5', 'api_closed', NULL, TRUE),
    ('deepseek', 'llms', 'deepseek-v4-pro', 'DeepSeek V4 Pro', 'open_weights', 'MIT', TRUE),
    ('deepseek', 'llms', 'deepseek-v4-1-flash', 'DeepSeek V4.1 Flash', 'open_weights', 'MIT', TRUE),
    ('alibaba-qwen', 'llms', 'qwen4-max', 'Qwen4-Max', 'api_closed', NULL, TRUE),
    ('alibaba-qwen', 'llms', 'qwen-3-8-max', 'Qwen 3.8 Max', 'hybrid', 'Custom-Qwen', TRUE),
    ('alibaba-qwen', 'llms', 'qwen3-14b', 'Qwen3 14B', 'open_weights', 'Apache-2.0', TRUE),
    ('alibaba-qwen', 'llms', 'qwen3-8b', 'Qwen3 8B', 'open_weights', 'Apache-2.0', TRUE),
    ('alibaba-qwen', 'llms', 'qwen3-5-9b', 'Qwen3.5 9B', 'open_weights', 'Apache-2.0', TRUE),
    ('alibaba-qwen', 'coding', 'qwen2-5-coder-14b', 'Qwen2.5 Coder 14B', 'open_weights', 'Apache-2.0', TRUE),
    ('google', 'llms', 'gemma-4-12b', 'Gemma 4 12B', 'open_weights', 'Apache-2.0', TRUE),
    ('google', 'llms', 'gemma-4-26b-a4b', 'Gemma 4 26B-A4B', 'open_weights', 'Apache-2.0', TRUE),
    ('google', 'llms', 'gemma-3-12b', 'Gemma 3 12B', 'open_weights', 'Gemma-License', TRUE),
    ('meta', 'llms', 'llama-4-maverick', 'Llama 4 Maverick', 'open_weights', 'Llama-4-Community', TRUE),
    ('meta', 'llms', 'llama-4-scout', 'Llama 4 Scout', 'open_weights', 'Llama-4-Community', TRUE),
    ('mistral', 'llms', 'mistral-large-4', 'Mistral Large 4', 'open_weights', 'Mistral-Ecosystem', TRUE),
    ('moonshot', 'llms', 'kimi-k3-1-pro', 'Kimi K3.1 Pro', 'hybrid', 'Modified-MIT', TRUE),
    ('zhipu', 'llms', 'glm-5-3-flash', 'GLM-5.3 Flash', 'open_weights', 'MIT', TRUE),
    ('deepseek', 'llms', 'deepseek-r1-distill-qwen-14b', 'DeepSeek-R1-Distill-Qwen-14B', 'open_weights', 'MIT', TRUE),
    ('microsoft', 'llms', 'phi-4-14b', 'Phi-4 14B', 'open_weights', 'MIT', TRUE),
    ('alibaba-qwen', 'embeddings_rerankers', 'qwen3-embedding-8b', 'Qwen3 Embedding 8B', 'open_weights', 'Apache-2.0', TRUE),
    ('baai', 'embeddings_rerankers', 'bge-m3', 'BGE-M3', 'open_weights', 'MIT', TRUE),
    ('jina', 'embeddings_rerankers', 'jina-embeddings-v4', 'Jina Embeddings v4', 'hybrid', 'Qwen-Research-NC', TRUE),
    ('liquidai', 'decision_models', 'd1-ultra', 'Liquid d1-ultra', 'api_closed', NULL, TRUE),
    ('google', 'decision_models', 'gemini-decision-1', 'Gemini Decision 1', 'api_closed', NULL, TRUE),
    ('typesafe', 'decision_models', 'jev-1-14', 'Jev 1.14', 'api_closed', NULL, TRUE),
    ('openai', 'decision_models', 'gpt-6-luna-decisions', 'GPT-6 Luna Decisions', 'api_closed', NULL, TRUE),
    ('perplexity', 'decision_models', 'pplx-decider-v1-2', 'Perplexity Decider V1.2', 'hybrid', NULL, TRUE),
    ('cloudflare', 'decision_models', 'clef', 'Cloudflare Clef', 'hybrid', NULL, TRUE),
    ('liquidai', 'decision_models', 'd1-1', 'Liquid d1.1', 'api_closed', NULL, TRUE)
) AS v(prov_slug, mod_slug, slug, name, access_type, weights_license, api_commercial)
JOIN providers p ON p.slug = v.prov_slug
JOIN modalities m ON m.slug = v.mod_slug
ON CONFLICT (slug) DO UPDATE SET
    weights_license = EXCLUDED.weights_license,
    name = EXCLUDED.name
WHERE ROW(models.weights_license, models.name)
    IS DISTINCT FROM ROW(EXCLUDED.weights_license, EXCLUDED.name);

-- Canonical Model Versions (strictly separating total_params_b vs active_params_b)
INSERT INTO model_versions (model_id, slug, version_label, context_window, total_params_b, active_params_b, is_current)
SELECT m.id, v.ver_slug, v.label, v.ctx, v.total_b, v.active_b, TRUE
FROM (VALUES
    ('gpt-5-4', 'gpt-5.4', '2026-03', 1050000, NULL::numeric, NULL::numeric),
    ('gpt-6-2-astra', 'gpt-6.2-astra', '2026-11', 1050000, NULL, NULL),
    ('gpt-6-2-sol', 'gpt-6.2-sol', '2026-11', 1050000, NULL, NULL),
    ('claude-fable-5-2', 'claude-fable-5.2', '2026-11', 1000000, NULL, NULL),
    ('claude-opus-5-5', 'claude-opus-5.5', '2026-09', 1000000, NULL, NULL),
    ('claude-opus-4-8', 'claude-opus-4.8', '2026-05', 1000000, NULL, NULL),
    ('claude-opus-4-5', 'claude-opus-4.5', '2025-11', 200000, NULL, NULL),
    ('claude-sonnet-5-5', 'claude-sonnet-5.5', '2026-09', 1000000, NULL, NULL),
    ('claude-sonnet-5', 'claude-sonnet-5', '2026-06', 1000000, NULL, NULL),
    ('claude-sonnet-4-5', 'claude-sonnet-4.5', '2025-09', 200000, NULL, NULL),
    ('gemini-3-1-pro', 'gemini-3.1-pro', '2026-02', 1048576, NULL, NULL),
    ('gemini-3-pro', 'gemini-3-pro', '2025-11', 1048576, NULL, NULL),
    ('gemini-4-neon', 'gemini-4-neon', '2026-11', 1048576, NULL, NULL),
    ('gemini-4-carbon', 'gemini-4-carbon', '2026-11', 1048576, NULL, NULL),
    ('grok-4-7', 'grok-4.7', '2026-10', 500000, NULL, NULL),
    ('grok-4-5', 'grok-4.5', '2026', 500000, NULL, NULL),
    ('deepseek-v4-pro', 'deepseek-v4-pro', '2026', 1000000, 1600.0, 49.0),
    ('deepseek-v4-1-flash', 'deepseek-v4.1-flash', '2026-10', 1000000, 763.0, 16.0),
    ('qwen4-max', 'qwen4-max', '2026-11', 1000000, 2728.0, 71.0),
    ('qwen-3-8-max', 'qwen-3.8-max', '2026', 262144, 2400.0, 95.0),
    ('qwen3-14b', 'qwen3-14b', 'v3', 32768, 14.8, 14.8),
    ('qwen3-8b', 'qwen3-8b', 'v3', 32768, 8.2, 8.2),
    ('qwen3-5-9b', 'qwen3.5-9b', 'v3.5', 262144, 9.0, 9.0),
    ('qwen2-5-coder-14b', 'qwen2.5-coder-14b', 'v2.5', 131072, 14.7, 14.7),
    ('gemma-4-12b', 'gemma-4-12b-it', 'v4', 262144, 11.95, 11.95),
    ('gemma-4-26b-a4b', 'gemma-4-26b-a4b', 'v4', 262144, 25.2, 3.8),
    ('gemma-3-12b', 'gemma-3-12b-it', 'v3', 131072, 12.0, 12.0),
    ('llama-4-maverick', 'llama-4-maverick', 'v4', 1000000, 400.0, 17.0),
    ('llama-4-scout', 'llama-4-scout', 'v4', 10000000, 109.0, 17.0),
    ('mistral-large-4', 'mistral-large-4', '2026-10', 262144, 1050.0, 52.0),
    ('kimi-k3-1-pro', 'kimi-k3.1-pro', '2026', 1000000, 2800.0, 104.0),
    ('glm-5-3-flash', 'glm-5.3-flash', '2026', 1000000, 320.0, 18.0),
    ('deepseek-r1-distill-qwen-14b', 'deepseek-r1-distill-qwen-14b', 'r1', 131072, 14.8, 14.8),
    ('phi-4-14b', 'phi-4', 'v4', 16384, 14.7, 14.7),
    ('qwen3-embedding-8b', 'qwen3-embedding-8b', 'v3', 32768, 8.0, 8.0),
    ('bge-m3', 'bge-m3', 'v1', 8192, 0.57, 0.57),
    ('jina-embeddings-v4', 'jina-embeddings-v4', 'v4', 32768, 3.8, 3.8),
    ('d1-ultra', 'd1-ultra', 'ultra', NULL, NULL, NULL),
    ('gemini-decision-1', 'gemini-decision-1', '1', NULL, NULL, NULL),
    ('jev-1-14', 'jev-1.14', 'preview', NULL, NULL, NULL),
    ('gpt-6-luna-decisions', 'gpt-6-luna-decisions', 'Luna Decisions', NULL, NULL, NULL),
    ('pplx-decider-v1-2', 'pplx-decider-v1.2', 'v1.2', NULL, NULL, NULL),
    ('clef', 'clef', 'base', NULL, NULL, NULL),
    ('d1-1', 'd1.1', '1.1', NULL, NULL, NULL)
) AS v(mod_slug, ver_slug, label, ctx, total_b, active_b)
JOIN models m ON m.slug = v.mod_slug
ON CONFLICT (slug) DO UPDATE SET
    context_window = EXCLUDED.context_window,
    total_params_b = EXCLUDED.total_params_b,
    active_params_b = EXCLUDED.active_params_b
WHERE ROW(model_versions.context_window, model_versions.total_params_b, model_versions.active_params_b)
    IS DISTINCT FROM ROW(EXCLUDED.context_window, EXCLUDED.total_params_b, EXCLUDED.active_params_b);

-- Populate Model Aliases matching ingest/model_aliases.json
INSERT INTO model_aliases (model_version_id, source_name, raw_identifier)
SELECT mv.id, a.src, a.raw_id
FROM (VALUES
    ('gemini-4-neon', 'pilot_ingestion', 'Gemini 4 Neon'),
    ('gemini-4-neon', 'lmarena', 'Gemini 4 Neon (High)'),
    ('claude-fable-5.2', 'livebench', 'Claude Fable 5.2 (xhigh)'),
    ('claude-fable-5.2', 'lmarena', 'Claude Fable 5.2 (Max)'),
    ('gpt-6.2-astra', 'livebench', 'GPT-6.2 Astra'),
    ('gpt-6.2-astra', 'lmarena', 'GPT-6.2 Astra (Max)'),
    ('claude-opus-5.5', 'livebench', 'Claude Opus 5.5'),
    ('claude-opus-5.5', 'lmarena', 'Claude Opus 5.5 (Max)'),
    ('gemini-4-carbon', 'livebench', 'Gemini 4 Carbon'),
    ('gemini-4-carbon', 'lmarena', 'Gemini 4 Carbon (High)'),
    ('gpt-6.2-sol', 'livebench', 'GPT-6.2 Sol'),
    ('gpt-6.2-sol', 'lmarena', 'GPT-6.2 Sol (Max)'),
    ('claude-sonnet-5.5', 'livebench', 'Claude Sonnet 5.5'),
    ('claude-sonnet-5.5', 'lmarena', 'Claude Sonnet 5.5 (Max)'),
    ('qwen4-max', 'livebench', 'Qwen4-Max'),
    ('qwen4-max', 'lmarena', 'Qwen4-Max (xHigh)'),
    ('deepseek-v4.1-flash', 'livebench', 'DeepSeek V4.1 Flash 1017open'),
    ('deepseek-v4.1-flash', 'lmarena', 'DeepSeek-V4.1-Flash-20261017 (Max)'),
    ('kimi-k3.1-pro', 'livebench', 'Kimi K3.1 Pro'),
    ('kimi-k3.1-pro', 'lmarena', 'Kimi K3.1 Pro (Max)'),
    ('grok-4.7', 'livebench', 'Grok 4.7'),
    ('grok-4.7', 'lmarena', 'Grok 4.7 (xHigh)'),
    ('glm-5.3-flash', 'livebench', 'GLM-5.3 Flashopen'),
    ('glm-5.3-flash', 'lmarena', 'GLM-5.3-Flash'),
    ('mistral-large-4', 'livebench', 'Mistral Large 4 1029open'),
    ('mistral-large-4', 'lmarena', 'Mistral Large 4'),
    ('claude-opus-4.5', 'bfcl_v4', 'Claude-Opus-4-5-20251101 (FC)'),
    ('claude-sonnet-4.5', 'bfcl_v4', 'Claude-Sonnet-4-5-20250929 (FC)'),
    ('gemini-3-pro', 'bfcl_v4', 'Gemini-3-Pro-Preview (Prompt)'),
    ('qwen3-8b', 'bfcl_v4', 'Qwen3-8B (FC)'),
    ('qwen3-14b', 'bfcl_v4', 'Qwen3-14B (FC)'),
    ('llama-4-maverick', 'bfcl_v4', 'Llama-4-Maverick-17B-128E-Instruct-FP8 (FC)'),
    ('gemma-3-12b-it', 'bfcl_v4', 'Gemma-3-12b-it (Prompt)'),
    ('phi-4', 'bfcl_v4', 'Phi-4 (Prompt)'),
    ('llama-4-scout', 'bfcl_v4', 'Llama-4-Scout-17B-16E-Instruct (FC)'),
    ('gemini-4-neon', 'pilot_ingestion', 'gemini-4-neon'),
    ('claude-fable-5.2', 'pilot_ingestion', 'claude-fable-5.2'),
    ('gpt-6.2-astra', 'pilot_ingestion', 'gpt-6.2-astra'),
    ('claude-opus-5.5', 'pilot_ingestion', 'claude-opus-5.5'),
    ('claude-opus-5.5', 'pilot_ingestion', 'Claude Opus 5.5 (High)'),
    ('gemini-4-carbon', 'pilot_ingestion', 'gemini-4-carbon'),
    ('gpt-6.2-sol', 'pilot_ingestion', 'gpt-6.2-sol'),
    ('claude-sonnet-5.5', 'pilot_ingestion', 'claude-sonnet-5.5'),
    ('claude-sonnet-5.5', 'pilot_ingestion', 'Claude Sonnet 5.5 (High)'),
    ('qwen4-max', 'pilot_ingestion', 'qwen4-max'),
    ('deepseek-v4.1-flash', 'pilot_ingestion', 'deepseek-v4.1-flash'),
    ('deepseek-v4.1-flash', 'pilot_ingestion', 'DeepSeek V4.1 Flash 1017'),
    ('kimi-k3.1-pro', 'pilot_ingestion', 'kimi-k3.1-pro'),
    ('grok-4.7', 'pilot_ingestion', 'grok-4.7'),
    ('glm-5.3-flash', 'pilot_ingestion', 'glm-5.3-flash'),
    ('glm-5.3-flash', 'pilot_ingestion', 'GLM-5.3 Flash'),
    ('mistral-large-4', 'pilot_ingestion', 'mistral-large-4'),
    ('claude-opus-4.5', 'pilot_ingestion', 'claude-opus-4.5'),
    ('claude-opus-4.5', 'pilot_ingestion', 'Claude-Opus-4-5-20251101 (Prompt)'),
    ('claude-sonnet-4.5', 'pilot_ingestion', 'claude-sonnet-4.5'),
    ('claude-sonnet-4.5', 'pilot_ingestion', 'Claude-Sonnet-4-5-20250929 (Prompt)'),
    ('gemini-3-pro', 'pilot_ingestion', 'gemini-3-pro'),
    ('gemini-3-pro', 'pilot_ingestion', 'Gemini-3-Pro-Preview (FC)'),
    ('qwen3-14b', 'pilot_ingestion', 'qwen3-14b'),
    ('qwen3-14b', 'pilot_ingestion', 'Qwen3-14B (Prompt)'),
    ('qwen3-8b', 'pilot_ingestion', 'qwen3-8b'),
    ('qwen3-8b', 'pilot_ingestion', 'Qwen3-8B (Prompt)'),
    ('gemma-3-12b-it', 'pilot_ingestion', 'gemma-3-12b-it'),
    ('phi-4', 'pilot_ingestion', 'phi-4'),
    ('llama-4-maverick', 'pilot_ingestion', 'llama-4-maverick'),
    ('llama-4-scout', 'pilot_ingestion', 'llama-4-scout'),
    ('d1-ultra', 'system-one-bench', 'd1-ultra'),
    ('d1-ultra', 'canonical-release', 'model:liquidai:d1-ultra'),
    ('gemini-decision-1', 'system-one-bench', 'gemini-decision-1'),
    ('gemini-decision-1', 'canonical-release', 'model:google:gemini-decision-1'),
    ('jev-1.14', 'system-one-bench', 'jev-1.14'),
    ('jev-1.14', 'system-one-bench', 'Jev 1.14'),
    ('jev-1.14', 'system-one-bench', 'typesafe/jev-1.14'),
    ('jev-1.14', 'canonical-release', 'model:typesafe:jev-1.14'),
    ('gpt-6-luna-decisions', 'system-one-bench', 'gpt-6-luna-decisions'),
    ('gpt-6-luna-decisions', 'system-one-bench', 'GPT-6 Luna Decisions'),
    ('gpt-6-luna-decisions', 'system-one-bench', 'openai/gpt-6-luna-decisions'),
    ('gpt-6-luna-decisions', 'canonical-release', 'model:openai:gpt-6-luna-decisions'),
    ('pplx-decider-v1.2', 'system-one-bench', 'pplx-decider-v1.2'),
    ('pplx-decider-v1.2', 'system-one-bench', 'Decider V1.2'),
    ('pplx-decider-v1.2', 'system-one-bench', 'perplexity/pplx-decider-v1.2'),
    ('pplx-decider-v1.2', 'system-one-bench', 'perplexity-ai/pplx-decider-v1.2'),
    ('pplx-decider-v1.2', 'canonical-release', 'model:perplexity:pplx-decider-v1.2'),
    ('clef', 'system-one-bench', 'clef'),
    ('clef', 'system-one-bench', 'Clef'),
    ('clef', 'system-one-bench', 'cloudflare/clef'),
    ('clef', 'system-one-bench', 'Cloudflare/clef'),
    ('clef', 'canonical-release', 'model:cloudflare:clef'),
    ('d1.1', 'system-one-bench', 'd1.1'),
    ('d1.1', 'system-one-bench', 'liquid/d1.1'),
    ('d1.1', 'system-one-bench', 'liquid/d1.1-20261027'),
    ('d1.1', 'canonical-release', 'model:liquidai:d1.1')
) AS a(ver_slug, src, raw_id)
JOIN model_versions mv ON mv.slug = a.ver_slug
ON CONFLICT (source_name, raw_identifier) DO NOTHING;

-- Population Cohorts
INSERT INTO population_cohorts (slug, modality_id, name, inclusion_rule)
SELECT c.slug, m.id, c.name, c.rule
FROM (VALUES
    ('llms', 'pilot_active_frontier_llms_2026', 'Pilot Active Frontier LLMs (2026)', 'Canonical frontier proprietary & open-weight flagships active in 2026'),
    ('llms', 'pilot_local_16gb_models_2026', 'Pilot Local 16 GB RAM Models (2026)', 'Open-weight candidates with total_params_b <= 15.0B for Q4 screening; actual fit depends on the runtime and context'),
    ('embeddings_rerankers', 'pilot_embeddings_2026', 'Pilot Active Embeddings (2026)', 'Active open-weight & commercial embedding models'),
    ('decision_models', 'system-one-decision-v1', 'System One Decision Models (v1 Staging)', 'Initial 7-model System One Bench text/hosted decision-model cohort (system-one-bench-2026-11-11).')
) AS c(mod_slug, slug, name, rule)
JOIN modalities m ON m.slug = c.mod_slug
ON CONFLICT (slug) DO UPDATE SET inclusion_rule = EXCLUDED.inclusion_rule
WHERE population_cohorts.inclusion_rule IS DISTINCT FROM EXCLUDED.inclusion_rule;

-- Populate Cohort Members
INSERT INTO population_cohort_members (cohort_id, model_version_id)
SELECT pc.id, mv.id
FROM (VALUES
    ('pilot_active_frontier_llms_2026', 'gemini-4-neon'),
    ('pilot_active_frontier_llms_2026', 'gemini-4-carbon'),
    ('pilot_active_frontier_llms_2026', 'claude-fable-5.2'),
    ('pilot_active_frontier_llms_2026', 'claude-opus-5.5'),
    ('pilot_active_frontier_llms_2026', 'claude-sonnet-5.5'),
    ('pilot_active_frontier_llms_2026', 'gpt-6.2-astra'),
    ('pilot_active_frontier_llms_2026', 'gpt-6.2-sol'),
    ('pilot_active_frontier_llms_2026', 'qwen4-max'),
    ('pilot_active_frontier_llms_2026', 'deepseek-v4.1-flash'),
    ('pilot_active_frontier_llms_2026', 'kimi-k3.1-pro'),
    ('pilot_active_frontier_llms_2026', 'grok-4.7'),
    ('pilot_active_frontier_llms_2026', 'glm-5.3-flash'),
    ('pilot_active_frontier_llms_2026', 'mistral-large-4'),
    ('pilot_local_16gb_models_2026', 'qwen3-8b'),
    ('pilot_local_16gb_models_2026', 'qwen3.5-9b'),
    ('pilot_local_16gb_models_2026', 'gemma-4-12b-it'),
    ('pilot_local_16gb_models_2026', 'gemma-3-12b-it'),
    ('pilot_local_16gb_models_2026', 'qwen3-14b'),
    ('pilot_local_16gb_models_2026', 'qwen2.5-coder-14b'),
    ('pilot_local_16gb_models_2026', 'deepseek-r1-distill-qwen-14b'),
    ('pilot_local_16gb_models_2026', 'phi-4'),
    ('pilot_embeddings_2026', 'qwen3-embedding-8b'),
    ('pilot_embeddings_2026', 'bge-m3'),
    ('pilot_embeddings_2026', 'jina-embeddings-v4'),
    ('system-one-decision-v1', 'd1-ultra'),
    ('system-one-decision-v1', 'gemini-decision-1'),
    ('system-one-decision-v1', 'jev-1.14'),
    ('system-one-decision-v1', 'gpt-6-luna-decisions'),
    ('system-one-decision-v1', 'pplx-decider-v1.2'),
    ('system-one-decision-v1', 'clef'),
    ('system-one-decision-v1', 'd1.1')
) AS cm(cohort_slug, ver_slug)
JOIN population_cohorts pc ON pc.slug = cm.cohort_slug
JOIN model_versions mv ON mv.slug = cm.ver_slug
ON CONFLICT (cohort_id, model_version_id) DO NOTHING;

-- Harnesses (Peak RAM and startup require a defined measurement protocol)
INSERT INTO harnesses (slug, name, harness_type, language_runtime, resource_tier, peak_ram_mb, startup_time_ms, supports_skills_spec, supports_mcp, sandbox_model, source_url) VALUES
('mini-swe-agent', 'mini-SWE-agent', 'open_source', 'Python', 'standard', NULL, NULL, FALSE, FALSE, 'docker', 'https://github.com/SWE-agent/mini-swe-agent'),
('openhands', 'OpenHands', 'open_source', 'Python', 'container_heavy', NULL, NULL, TRUE, TRUE, 'docker', 'https://github.com/OpenHands/OpenHands'),
('codex-cli', 'Codex CLI', 'open_source', 'Rust', 'ultra_light', NULL, NULL, TRUE, TRUE, 'local_subprocess', 'https://github.com/openai/codex'),
('zeroclaw', 'ZeroClaw', 'open_source', 'Rust', 'ultra_light', NULL, NULL, TRUE, TRUE, 'local_subprocess', 'https://github.com/zeroclaw-labs/zeroclaw'),
('nullclaw', 'NullClaw', 'open_source', 'Zig', 'ultra_light', NULL, NULL, TRUE, TRUE, 'local_subprocess', 'https://github.com/nullclaw/nullclaw')
ON CONFLICT (slug) DO UPDATE SET peak_ram_mb = EXCLUDED.peak_ram_mb, startup_time_ms = EXCLUDED.startup_time_ms
WHERE ROW(harnesses.peak_ram_mb, harnesses.startup_time_ms)
    IS DISTINCT FROM ROW(EXCLUDED.peak_ram_mb, EXCLUDED.startup_time_ms);
