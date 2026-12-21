-- ============================================================================
-- Bench 101 Seed 01: Licenses, Modalities (14), Task Categories (40), and Canonical Metrics
-- ============================================================================

INSERT INTO licenses (slug, name, spdx_id, is_osi_approved, commercial_allowed, attribution_required, license_url) VALUES
('MIT', 'MIT License', 'MIT', TRUE, TRUE, TRUE, 'https://opensource.org/licenses/MIT'),
('Apache-2.0', 'Apache License 2.0', 'Apache-2.0', TRUE, TRUE, TRUE, 'https://www.apache.org/licenses/LICENSE-2.0'),
('CC-BY-4.0', 'Creative Commons Attribution 4.0', 'CC-BY-4.0', FALSE, TRUE, TRUE, 'https://creativecommons.org/licenses/by/4.0/'),
('CC0-1.0', 'Creative Commons Zero v1.0 Universal', 'CC0-1.0', FALSE, TRUE, FALSE, 'https://creativecommons.org/publicdomain/zero/1.0/'),
('CC-BY-NC-4.0', 'Creative Commons Attribution-NonCommercial 4.0', 'CC-BY-NC-4.0', FALSE, FALSE, TRUE, 'https://creativecommons.org/licenses/by-nc/4.0/'),
('Llama-4-Community', 'Llama 4 Community License', NULL, FALSE, TRUE, TRUE, 'https://ai.meta.com/llama/license/'),
('Gemma-License', 'Gemma Terms of Use', NULL, FALSE, TRUE, TRUE, 'https://gemma.ai/resources/terms/'),
('Modified-MIT', 'Modified MIT (Kimi / Mistral)', NULL, FALSE, TRUE, TRUE, NULL),
('Mistral-Ecosystem', 'Mistral Ecosystem Open Weight License', NULL, FALSE, TRUE, TRUE, 'https://mistral.ai/licenses/'),
('Custom-Qwen', 'Qwen Custom License', NULL, FALSE, TRUE, TRUE, NULL),
('Qwen-Research-NC', 'Qwen Research License (Non-Commercial)', NULL, FALSE, FALSE, TRUE, NULL),
('Proprietary', 'Proprietary / Closed Weights', NULL, FALSE, TRUE, FALSE, NULL)
ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    spdx_id = EXCLUDED.spdx_id,
    is_osi_approved = EXCLUDED.is_osi_approved,
    commercial_allowed = EXCLUDED.commercial_allowed,
    attribution_required = EXCLUDED.attribution_required,
    license_url = COALESCE(EXCLUDED.license_url, licenses.license_url)
WHERE ROW(licenses.name, licenses.spdx_id, licenses.is_osi_approved, licenses.commercial_allowed, licenses.attribution_required, licenses.license_url)
    IS DISTINCT FROM ROW(EXCLUDED.name, EXCLUDED.spdx_id, EXCLUDED.is_osi_approved, EXCLUDED.commercial_allowed, EXCLUDED.attribution_required, COALESCE(EXCLUDED.license_url, licenses.license_url));

INSERT INTO modalities (slug, name, display_order, is_active) VALUES
('llms', 'LLMs', 10, TRUE),
('coding', 'Coding', 20, TRUE),
('decision_models', 'Decision Models', 30, TRUE),
('agents', 'Agents', 40, TRUE),
('image_generation', 'Image Generation', 50, TRUE),
('video_generation', 'Video Generation', 60, TRUE),
('vision_multimodal', 'Vision & Multimodal', 70, TRUE),
('audio', 'Audio', 80, TRUE),
('embeddings_rerankers', 'Embeddings & Rerankers', 90, TRUE),
('predictive_models', 'Predictive Models', 100, TRUE),
('skills', 'Skills', 110, TRUE),
('harnesses', 'Harnesses', 120, TRUE),
('traditional_cv', 'Traditional Computer Vision', 130, FALSE),
('3d_spatial', '3D & Spatial Models', 140, FALSE)
ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    display_order = EXCLUDED.display_order,
    is_active = EXCLUDED.is_active
WHERE ROW(modalities.name, modalities.display_order, modalities.is_active)
    IS DISTINCT FROM ROW(EXCLUDED.name, EXCLUDED.display_order, EXCLUDED.is_active);

-- Task Categories (40 Pilot + V1 core)
INSERT INTO task_categories (modality_id, slug, name)
SELECT m.id, t.slug, t.name
FROM (VALUES
    ('llms', 'general_chat_instruction', 'General Chat & Instruction Following'),
    ('llms', 'complex_reasoning_math', 'Complex Reasoning & Math'),
    ('llms', 'scientific_reasoning', 'Scientific Reasoning'),
    ('llms', 'factuality_grounding', 'Factuality & Grounding'),
    ('llms', 'structured_extraction', 'Structured Field Extraction'),
    ('llms', 'structured_data_analysis', 'Structured Data Analysis'),
    ('llms', 'long_context_synthesis', 'Long-Context Synthesis'),
    ('llms', 'summarization', 'Summarization'),
    ('llms', 'translation_quality', 'Translation Quality'),
    ('llms', 'text_classification', 'Text Classification'),
    ('llms', 'multilingual_tasks', 'Multilingual Tasks'),
    ('llms', 'local_edge_text', 'Local / Edge Text (16 GB RAM)'),
    ('coding', 'repo_bug_fixing', 'Repository Bug Fixing'),
    ('coding', 'terminal_cli_engineering', 'Terminal & CLI Engineering'),
    ('coding', 'algorithmic_competitive_code', 'Algorithmic & Competitive Coding'),
    ('coding', 'greenfield_app_building', 'Greenfield App Building'),
    ('coding', 'autocomplete_low_latency', 'Low-Latency Autocomplete'),
    ('coding', 'refactoring_quality', 'Refactoring Quality'),
    ('coding', 'language_specific_coding', 'Language-Specific Coding'),
    ('coding', 'test_generation', 'Test Generation'),
    ('coding', 'code_review_debugging', 'Code Review & Debugging'),
    ('decision_models', 'decision_accuracy_calibration', 'Decision Accuracy & Calibration'),
    ('decision_models', 'multi_step_planning', 'Multi-Step Planning'),
    ('decision_models', 'constraint_satisfaction', 'Constraint Satisfaction'),
    ('decision_models', 'decision_consistency', 'Decision Consistency (pass^k)'),
    ('agents', 'function_tool_calling', 'Function & Tool Calling'),
    ('agents', 'policy_bound_support_agent', 'Policy-Bound Support Agents'),
    ('agents', 'computer_browser_use', 'Computer & Browser Use'),
    ('agents', 'deep_web_research', 'Deep Web Research'),
    ('agents', 'long_running_reliability_recovery', 'Long-Running Reliability & Failure Recovery'),
    ('embeddings_rerankers', 'rag_semantic_retrieval', 'RAG Semantic Retrieval'),
    ('embeddings_rerankers', 'semantic_similarity_classification', 'Semantic Similarity & Classification'),
    ('embeddings_rerankers', 'multilingual_cross_lingual_search', 'Multilingual & Cross-Lingual Search'),
    ('embeddings_rerankers', 'code_retrieval', 'Code Retrieval'),
    ('embeddings_rerankers', 'reranking_clustering', 'Reranking & Clustering'),
    ('embeddings_rerankers', 'storage_indexing_efficiency', 'Storage & Indexing Efficiency'),
    ('skills', 'skill_augmented_workflows', 'Skill-Augmented Workflows'),
    ('skills', 'skill_generation_distillation', 'Skill Generation & Distillation'),
    ('harnesses', 'harness_runtime_efficiency', 'Harness Runtime Efficiency'),
    ('harnesses', 'harness_model_compatibility', 'Harness-Model Compatibility')
) AS t(mod_slug, slug, name)
JOIN modalities m ON m.slug = t.mod_slug
ON CONFLICT (slug) DO UPDATE SET modality_id = EXCLUDED.modality_id, name = EXCLUDED.name
WHERE ROW(task_categories.modality_id, task_categories.name)
    IS DISTINCT FROM ROW(EXCLUDED.modality_id, EXCLUDED.name);

-- Canonical Non-Composite Metrics
INSERT INTO metrics (slug, name, version_label, is_composite, unit, higher_is_better, scale_min, scale_max, definition) VALUES
('accuracy_pct', 'Accuracy', '1.0', FALSE, '%', TRUE, 0, 100, 'Exact-match or MCQ correctness percentage.'),
('pass_at_1', 'Pass@1', '1.0', FALSE, '%', TRUE, 0, 100, 'Fraction of tasks solved on the first attempt.'),
('pass_at_2', 'Pass@2', '1.0', FALSE, '%', TRUE, 0, 100, 'Fraction of tasks solved within two attempts.'),
('pass_pow_k', 'Pass^k (Consistency)', '1.0', FALSE, '%', TRUE, 0, 100, 'Probability that all k independent trials succeed.'),
('resolved_pct', 'Issue Resolved Rate', '1.0', FALSE, '%', TRUE, 0, 100, 'Percentage of repo or terminal tasks passing hidden tests.'),
('elo_rating', 'Bradley-Terry Elo', '1.0', FALSE, 'elo', TRUE, NULL, NULL, 'Blind human pairwise preference Elo rating.'),
('ndcg_at_10', 'NDCG@10', '1.0', FALSE, 'score_0_1', TRUE, 0, 1, 'Normalized Discounted Cumulative Gain at top 10 retrieved results.'),
('wer_pct', 'Word Error Rate (WER)', '1.0', FALSE, '%', FALSE, 0, 200, 'Word-level transcription error rate.'),
('cost_per_task_usd', 'Mean Cost per Task', '1.0', FALSE, 'usd', FALSE, 0, NULL, 'Total realized API spend divided by attempted tasks.'),
('cost_per_successful_task_usd', 'Cost per Successful Task', '1.0', FALSE, 'usd', FALSE, 0, NULL, 'Total cost per task normalized by solve rate.'),
('ttft_ms', 'Time to First Token (TTFT)', '1.0', FALSE, 'ms', FALSE, 0, NULL, 'Latency until first streamed token.'),
('ttfat_ms', 'Time to First Answer Token (TTFAT)', '1.0', FALSE, 'ms', FALSE, 0, NULL, 'Latency until first visible answer token after reasoning.'),
('tps', 'Output Throughput', '1.0', FALSE, 'tokens_per_sec', TRUE, 0, NULL, 'Generated output tokens per second.'),
('wall_clock_sec', 'Wall-Clock Time per Task', '1.0', FALSE, 'sec', FALSE, 0, NULL, 'Total elapsed wall-clock seconds per task.'),
('peak_ram_mb', 'Peak System RAM (RSS)', '1.0', FALSE, 'mb', FALSE, 0, NULL, 'Peak host RAM footprint in megabytes.'),
('skill_lift_pp', 'Skill Lift', '1.0', FALSE, 'percentage_points', TRUE, -100, 100, 'Pass rate delta between curated-skill and no-skill baseline.')
ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    version_label = EXCLUDED.version_label,
    unit = EXCLUDED.unit,
    higher_is_better = EXCLUDED.higher_is_better,
    scale_min = EXCLUDED.scale_min,
    scale_max = EXCLUDED.scale_max,
    definition = EXCLUDED.definition
WHERE ROW(metrics.name, metrics.version_label, metrics.unit, metrics.higher_is_better, metrics.scale_min, metrics.scale_max, metrics.definition)
    IS DISTINCT FROM ROW(EXCLUDED.name, EXCLUDED.version_label, EXCLUDED.unit, EXCLUDED.higher_is_better, EXCLUDED.scale_min, EXCLUDED.scale_max, EXCLUDED.definition);
