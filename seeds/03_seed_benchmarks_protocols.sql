-- ============================================================================
-- Bench 101 Seed 03: Pilot Benchmarks, Versions, Composite Metrics, Protocols & Task Map
-- Registry metadata only. Source and result publication is a separate ingestion step.
-- ============================================================================

INSERT INTO benchmarks (modality_id, slug, name, methodology_summary, what_it_measures, what_it_misses, source_url)
SELECT m.id, b.slug, b.name, b.meth, b.measures, b.misses, b.url
FROM (VALUES
    ('llms', 'epoch-eci', 'Epoch Capabilities Index', 'Bayesian Beta-IRT across standardized frontier evals', 'Latent general capability trajectory across time', 'Cost, latency, and local 16 GB RAM feasibility', 'https://epoch.ai/eci'),
    ('llms', 'lmarena-text', 'LMArena Text Arena', 'Blind human pairwise Elo with optional style control', 'Real-world user chat preference', 'Deterministic task correctness and API cost', 'https://arena.ai/leaderboard/chat/text'),
    ('llms', 'livebench', 'LiveBench', 'Contamination-resistant monthly/release suites', 'Long-horizon agentic, coding, data analysis, research, reasoning', 'Multi-week human preference', 'https://livebench.ai/'),
    ('coding', 'terminal-bench', 'Terminal-Bench', 'Containerized real CLI & software engineering tasks via Harbor', 'Real shell, debugging, and systems engineering execution', 'Pure UI/frontend design', 'https://www.tbench.ai/'),
    ('coding', 'bfcl', 'Berkeley Function Calling Leaderboard (BFCL)', 'Multi-turn and multi-step tool/function calling evaluation', 'Function-calling accuracy, AST correctness, and cost/latency', 'Long-horizon repository refactoring', 'https://gorilla.cs.berkeley.edu/leaderboard.html'),
    ('embeddings_rerankers', 'mteb', 'MTEB / MMTEB', 'Standardized retrieval, clustering, reranking, and STS suites', 'Embedding retrieval quality across English & 50+ languages', 'Vector index build latency & runtime memory', 'https://huggingface.co/spaces/mteb/leaderboard'),
    ('decision_models', 'system-one-bench', 'System One Bench', 'Hosted decision-model benchmark across text/vision scenarios and language slices', 'Decision accuracy, calibration, and slice consistency across English, French, and Arabic', 'Open-weights local deployment latency and multi-turn tool-use trajectories', 'https://systemonebench.dev/')
) AS b(mod_slug, slug, name, meth, measures, misses, url)
JOIN modalities m ON m.slug = b.mod_slug
ON CONFLICT (slug) DO UPDATE SET
    methodology_summary = EXCLUDED.methodology_summary,
    source_url = EXCLUDED.source_url
WHERE ROW(benchmarks.methodology_summary, benchmarks.source_url)
    IS DISTINCT FROM ROW(EXCLUDED.methodology_summary, EXCLUDED.source_url);

INSERT INTO benchmark_versions (benchmark_id, slug, version_label, task_count, saturation_status, released_at, source_url)
SELECT b.id, v.ver_slug, v.label, v.tasks, v.sat, v.rel_date::date, v.url
FROM (VALUES
    ('epoch-eci', 'epoch-eci-2026-11', '2026-11 (Beta-IRT)', NULL, 'active', '2026-11-04', 'https://epoch.ai/eci'),
    ('lmarena-text', 'lmarena-text-2026-11', '2026-11', NULL, 'active', '2026-11-01', 'https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset'),
    ('lmarena-text', 'lmarena-agent-capability-2026-11', 'Agent Capability (2026-11)', NULL, 'active', '2026-11-01', 'https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset'),
    ('livebench', 'livebench-2-0-2026-11-06', '2.0 (2026-11-06)', 471, 'active', '2026-11-06', 'https://livebench.ai/'),
    ('livebench', 'livebench-1-0-2026-06-25', '1.0 (Frozen 2026-06-25)', NULL, 'near_saturated', '2026-06-25', 'https://livebench.ai/v1/table_2026_06_25.csv'),
    ('terminal-bench', 'terminal-bench-4-1', '4.1.0', 66, 'active', '2026-11-09', 'https://www.tbench.ai/'),
    ('terminal-bench', 'terminal-bench-2-1', '2.1', 89, 'active', '2026-05-01', 'https://github.com/harbor-framework/terminal-bench-2-1'),
    ('bfcl', 'bfcl-v4-2026-04', 'BFCL v4 (2026-04)', NULL, 'active', '2026-04-12', 'https://gorilla.cs.berkeley.edu/leaderboard.html'),
    ('mteb', 'mteb-eng-v2', 'MTEB(eng, v2)', 41, 'active', '2025-01-01', 'https://huggingface.co/spaces/mteb/leaderboard'),
    ('system-one-bench', 'system-one-bench-2026-11-11', '2026-11-11', NULL, 'active', '2026-11-11', 'https://systemonebench.dev/')
) AS v(bench_slug, ver_slug, label, tasks, sat, rel_date, url)
JOIN benchmarks b ON b.slug = v.bench_slug
ON CONFLICT (slug) DO UPDATE SET
    task_count = EXCLUDED.task_count,
    saturation_status = EXCLUDED.saturation_status
WHERE ROW(benchmark_versions.task_count, benchmark_versions.saturation_status)
    IS DISTINCT FROM ROW(EXCLUDED.task_count, EXCLUDED.saturation_status);

-- Benchmark-Specific Composite Metrics
INSERT INTO metrics (slug, name, version_label, is_composite, benchmark_version_id, unit, higher_is_better, scale_min, scale_max, definition)
SELECT m.slug, m.name, m.ver, TRUE, bv.id, m.unit, TRUE, m.smin, m.smax, m.defn
FROM (VALUES
    ('epoch-eci-2026-11', 'epoch_eci_beta_irt_v2026_11', 'Epoch Capabilities Index (Beta-IRT)', '2026-11', 'eci_points', 0, 300, 'Bayesian Beta-IRT latent capability anchored to Claude 3.5 Sonnet=130 and GPT-5=150.'),
    ('livebench-2-0-2026-11-06', 'livebench_2_weighted_v2026_11', 'LiveBench 2.0 Weighted Overall', '2026-11-06', 'score_0_100', 0, 100, 'Weighted mean across 7 categories (2.0/1.5/1.5/1/1/1/1), excluding missing suites.'),
    ('system-one-bench-2026-11-11', 'system_one_index', 'System One Index', '2026-11-11', '0-100', 0, 100, 'System One Bench composite decision accuracy and calibration index (0-100).')
) AS m(bv_slug, slug, name, ver, unit, smin, smax, defn)
JOIN benchmark_versions bv ON bv.slug = m.bv_slug
ON CONFLICT (slug) DO UPDATE SET definition = EXCLUDED.definition
WHERE ROW(metrics.definition)
    IS DISTINCT FROM ROW(EXCLUDED.definition);

-- Explicit Comparable Evaluation Protocols
INSERT INTO evaluation_protocols (slug, benchmark_version_id, style_control, provenance_tier, protocol_notes)
SELECT p.slug, bv.id, p.style_ctrl, p.tier, p.notes
FROM (VALUES
    ('epoch-eci-2026-11', 'epoch-eci-beta-irt-2026-11', NULL, 'standardized_harness', 'Epoch AI standardized Bayesian Beta-IRT fit'),
    ('lmarena-text-2026-11', 'lmarena-text-style-control-2026-11', TRUE, 'third_party_leaderboard', 'LMArena Text Arena with style_control=TRUE and category=overall'),
    ('lmarena-agent-capability-2026-11', 'lmarena-agent-capability-2026-11-standard', NULL, 'third_party_leaderboard', 'LMArena Agent Capability Elo via CC-BY-4.0 HF Parquet'),
    ('livebench-2-0-2026-11-06', 'livebench-2-0-highest-effort-2026-11-06', NULL, 'standardized_harness', 'LiveBench 2.0 single run at model highest supported effort'),
    ('bfcl-v4-2026-04', 'bfcl-v4-2026-04-standard', NULL, 'third_party_leaderboard', 'BFCL v4 accuracy_pct (Apache-2.0 leaderboard stats)'),
    ('mteb-eng-v2', 'mteb-eng-v2-standard', NULL, 'third_party_leaderboard', 'MTEB English v2 fixed 41-task suite')
) AS p(bv_slug, slug, style_ctrl, tier, notes)
JOIN benchmark_versions bv ON bv.slug = p.bv_slug
ON CONFLICT (slug) DO UPDATE SET
    style_control = EXCLUDED.style_control,
    protocol_notes = EXCLUDED.protocol_notes
WHERE ROW(evaluation_protocols.style_control, evaluation_protocols.protocol_notes)
    IS DISTINCT FROM ROW(EXCLUDED.style_control, EXCLUDED.protocol_notes);

-- Benchmark-to-Task-Category Relevance Map
INSERT INTO benchmark_task_map (benchmark_version_id, task_category_id, relevance_weight)
SELECT bv.id, tc.id, btm.wt
FROM (VALUES
    ('epoch-eci-2026-11', 'general_chat_instruction', 0.90),
    ('epoch-eci-2026-11', 'complex_reasoning_math', 1.00),
    ('lmarena-text-2026-11', 'general_chat_instruction', 1.00),
    ('lmarena-agent-capability-2026-11', 'function_tool_calling', 0.95),
    ('lmarena-agent-capability-2026-11', 'long_running_reliability_recovery', 0.90),
    ('livebench-2-0-2026-11-06', 'complex_reasoning_math', 0.90),
    ('livebench-2-0-2026-11-06', 'structured_data_analysis', 0.95),
    ('terminal-bench-4-1', 'terminal_cli_engineering', 1.00),
    ('terminal-bench-4-1', 'repo_bug_fixing', 0.85),
    ('bfcl-v4-2026-04', 'function_tool_calling', 1.00),
    ('mteb-eng-v2', 'rag_semantic_retrieval', 1.00),
    ('mteb-eng-v2', 'reranking_clustering', 0.85),
    ('system-one-bench-2026-11-11', 'decision_accuracy_calibration', 1.00)
) AS btm(bv_slug, tc_slug, wt)
JOIN benchmark_versions bv ON bv.slug = btm.bv_slug
JOIN task_categories tc ON tc.slug = btm.tc_slug
ON CONFLICT (benchmark_version_id, task_category_id) DO UPDATE SET relevance_weight = EXCLUDED.relevance_weight
WHERE ROW(benchmark_task_map.relevance_weight)
    IS DISTINCT FROM ROW(EXCLUDED.relevance_weight);

-- Scoped System One Bench Protocols (all, lang:en, lang:fr, lang:ar)
INSERT INTO evaluation_protocols (slug, benchmark_version_id, provenance_tier, protocol_notes, conditions)
SELECT p.slug, bv.id, 'third_party_leaderboard', p.notes, p.conds::jsonb
FROM (VALUES
    ('protocol:systemonebench:text:hosted', 'System One Bench text/hosted protocol (slice=all)', '{"track": "text", "serving": "hosted", "slice": "all"}'),
    ('protocol:systemonebench:text:hosted:lang:en', 'System One Bench text/hosted protocol (slice=lang:en)', '{"track": "text", "serving": "hosted", "slice": "lang:en"}'),
    ('protocol:systemonebench:text:hosted:lang:fr', 'System One Bench text/hosted protocol (slice=lang:fr)', '{"track": "text", "serving": "hosted", "slice": "lang:fr"}'),
    ('protocol:systemonebench:text:hosted:lang:ar', 'System One Bench text/hosted protocol (slice=lang:ar)', '{"track": "text", "serving": "hosted", "slice": "lang:ar"}')
) AS p(slug, notes, conds)
CROSS JOIN benchmark_versions bv
WHERE bv.slug = 'system-one-bench-2026-11-11'
ON CONFLICT (slug) DO UPDATE SET
    protocol_notes = EXCLUDED.protocol_notes,
    conditions = EXCLUDED.conditions
WHERE ROW(evaluation_protocols.protocol_notes, evaluation_protocols.conditions)
    IS DISTINCT FROM ROW(EXCLUDED.protocol_notes, EXCLUDED.conditions);
