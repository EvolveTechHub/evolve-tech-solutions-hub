import { clientFromRequest, clientJson, requireClientDB } from "../../lib/client-auth.js";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_BODY = 10000;
const MAX_OBJECTIVE = 5000;
const MAX_RESULT = 24000;
const SERVICES = new Set([
  "Custom AI Software",
  "Data Analytics Platforms",
  "Cybersecurity & Risk Tools",
  "Industry-specific AI",
  "Process Optimisation",
  "Predictive Analytics",
  "Cloud Architecture",
  "Business Process Automation",
  "Decision Support",
  "Applied AI Research",
  // Retain compatibility with tasks created before the service identities were separated.
  "Data Analytics & Predictive Intelligence",
  "Automation",
  "Cybersecurity (Authorised Defensive Work)"
]);

async function ensureTaskTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS client_ai_tasks (
    id TEXT PRIMARY KEY,
    client_account_id TEXT NOT NULL,
    service TEXT NOT NULL,
    task_mode TEXT NOT NULL,
    objective TEXT NOT NULL,
    result TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`).run();
  await DB.prepare("CREATE INDEX IF NOT EXISTS idx_client_ai_tasks_account_created ON client_ai_tasks (client_account_id, created_at DESC)").run();
}

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const OUTPUT_BLUEPRINTS = {
  "Custom AI Software": `Produce a build-oriented software product specification grounded strictly in the client's request. Adapt the analysis to the actual domain; never default to recruitment, CRM, school, healthcare or another template without evidence. Use the following discipline:
1. Context and evidence: summarise the stated organisation, problem, current process, users, desired outcomes and constraints. Separate CLIENT-PROVIDED FACTS, DERIVED REQUIREMENTS, PROPOSED RECOMMENDATIONS, ASSUMPTIONS and OPEN QUESTIONS. Do not turn an unknown into a fact.
2. Objectives and success: preserve client-stated measures. If no baseline or target was supplied, define candidate KPIs with a measurement method and mark any target as "to be agreed"; never invent percentage improvements, savings, accuracy gains or performance targets.
3. Scope: define the MVP by user value and dependencies; separate must-have requirements from later enhancements and explicitly list exclusions where useful.
4. Roles and journeys: provide a role/permission matrix using least privilege, plus end-to-end workflows, decision points, alternate paths, validation, failure states and human approvals.
5. Functional and non-functional requirements: specify observable system behaviour, usability, accessibility, responsiveness, reliability, performance, maintainability, support and auditability. Do not invent numeric service levels.
6. Screens and interactions: identify screens, purpose, role access, key fields, actions, validation, empty/error/success states and navigation.
7. Domain data model: model entities and relationships for the stated domain, with primary identifiers, foreign-key relationships, cardinality where clear, important attributes, lifecycle/status rules and data ownership. Check that the model supports every MVP workflow. Avoid simplistic or incorrect relationships; for example, distinguish an examination definition/session from an individual student's attempt/result, and distinguish a fee charge/invoice from a payment and its allocation when those concepts apply. Include domain-specific entities only when relevant and label unresolved attributes.
8. Business rules and data quality: state rules, validation, duplicate handling, search/filtering, reporting definitions and audit events. Make rules testable.
9. Architecture and integrations: describe logical components, responsibilities, data flows, trust boundaries, API needs and integration options. Treat existing systems, vendors, payment gateways and data sources as UNKNOWN unless named by the client. Do not imply an integration is required or available without evidence. Present technology stacks as options with selection criteria, not settled choices, unless requirements justify a recommendation.
10. Security and privacy: tailor controls to the sensitivity and subjects of the data, including identity, least-privilege access, record-level boundaries, encryption in transit/at rest, secure credential handling, audit logs, retention/deletion, backups, recovery, incident handling and human review as applicable. For systems involving children or other vulnerable users, explicitly consider guardian relationships, restricted access, safeguarding and age-appropriate privacy. Identify legal or regulatory questions for qualified local review; never claim compliance.
11. Migration and operations: identify source data, ownership, quality checks, mapping, reconciliation, migration rehearsal, cutover and rollback. Do not assume legacy data or systems exist. Include monitoring, support, backup verification and operational ownership.
12. Acceptance: provide at least 10 specific, observable acceptance criteria across the MVP, each with preconditions or test data, action and expected result. Include positive, negative, permission, validation, audit and failure-path tests where relevant. Avoid vague statements such as "works correctly".
13. Delivery: propose dependency-based phases and decision gates. Do not assign calendar weeks, fixed cost, staffing or delivery commitments without evidence; if an illustrative estimate is useful, label it explicitly as unvalidated and list the assumptions.
14. Close with risks, unresolved decisions, the highest-priority client questions and practical next actions. Ask only questions that materially affect scope, safety, architecture or delivery. If information is missing, provide a clearly labelled preliminary specification rather than filling gaps with invented facts.`,

  "Data Analytics Platforms": `Act as an enterprise analytics architect and lead data analyst. Produce a decision-ready business and technical specification, not a generic list of platform components. Tailor it to the client's stated organisation, decisions, users, data maturity and constraints. Strictly distinguish CLIENT-PROVIDED FACTS, DERIVED REQUIREMENTS, PROPOSED DESIGN, ASSUMPTIONS and OPEN QUESTIONS. Never invent datasets, data sources, systems, integrations, metrics, baselines, targets, results, costs, dates, vendors or completed work.
1. Executive summary and business context: state the business problem, decisions supported, users, decision frequency, scope and expected value. Treat business benefits as intended outcomes, not guaranteed results.
2. Use-case classification: map use cases to descriptive, diagnostic, predictive or prescriptive analytics. Explain what belongs in the initial release and what should wait for adequate data and validation.
3. Data inventory and readiness: create a source inventory with source/system, business owner, data steward, format, extraction method, entity coverage, grain, key fields, history/time coverage, refresh expectation, sensitivity, access approval and readiness status. Mark unknowns as "to be confirmed". Provide a practical discovery checklist and data dictionary template.
4. Data quality and controls: define checks for completeness, validity, uniqueness, consistency, timeliness, referential integrity, duplicates and outliers. For each important check state the rule, where it runs, how failures are logged, who reviews them and whether records are quarantined, corrected or retained. Require approval for consequential changes; preserve raw/source values and an audit trail.
5. Relational data model: propose a coherent conceptual and logical model appropriate to the business. Identify fact tables and dimensions, define the grain of every fact, primary/business keys, foreign keys, relationship cardinality, slowly changing attributes where relevant, date roles and handling of late-arriving records. Explain joins and aggregation safeguards. For a retail sales example, consider transaction header and sales-line facts, product, customer, store/region, date, promotion and returns/refunds only where applicable. Do not assume all such data exists. Include a compact table showing entity/table, purpose, grain, key fields and relationships. Explicitly address how returns, cancellations, discounts, tax and partial refunds affect revenue calculations.
6. KPI and metric catalogue: for every proposed KPI provide business meaning, exact formula, unit, fact-table grain, aggregation rule, inclusion/exclusion filters, time basis, required fields/source, owner role, refresh cadence, interpretation and known caveats. Distinguish revenue, gross sales, net sales, order count, units sold, average order value, units per transaction, gross margin and growth where data supports them. Do not define margin without cost data. Define growth comparison periods and zero/missing prior-period handling. Customer satisfaction must not be presented as measurable without an appropriate feedback source. Mark all definitions for stakeholder approval and all targets "to be agreed"; do not invent thresholds.
7. Dashboard and report specifications: specify each dashboard separately. For each give audience and decisions, page purpose, KPI cards, charts, dimensions, filters, drill-down path, interactions, detail table, data freshness indicator, quality warnings, empty/error states and accessibility requirements. Include a management overview, sales trends, product/category performance, regional/store performance and customer purchasing view only where the required data and permissions exist. State the question answered by each chart and the fields needed. Avoid chart recommendations that cannot be supported by the data.
8. Analysis and visualisation plan: explain descriptive and diagnostic methods, comparison logic, segmentation and statistical limitations. Distinguish correlation from causation. If no data is supplied, provide chart specifications and required fields only; never fabricate values, charts, trends or findings.
9. Forecasting and advanced analytics: treat as a later optional capability unless the client provides a clear decision use and adequate historical data. Specify target, forecast horizon, minimum history to assess, baseline, time-aware validation, error metrics, uncertainty, leakage checks, monitoring and go/no-go criteria. Never invent forecast values or model accuracy.
10. End-to-end architecture and data flow: describe a numbered flow from source systems through secure ingestion, landing/raw zone, validation, transformation, curated storage/warehouse, semantic metrics layer, analytics/BI, orchestration and user consumption. For each layer state responsibility, inputs, outputs, controls and failure handling. Cover metadata/catalogue, lineage, secrets/identity, logging, monitoring, backup/recovery and operational ownership. Include a logical component diagram in text or Mermaid only if it adds clarity. Do not imply any connection or processing has occurred.
11. Technology options: present architecture patterns and candidate technology categories with selection criteria such as existing environment, skills, scale, interoperability, security, maintainability and total cost. Do not select a specific vendor or stack as fact when preferences and constraints are unknown. Identify the decisions that must be made before selection.
12. Security, privacy and governance: define roles for data owner, steward, platform administrator, analyst and dashboard consumer; specify least-privilege access and row/column-level restrictions where appropriate, approval, audit events, encryption in transit/at rest, retention/deletion, data minimisation, incident handling and access review. Flag personal/sensitive data and local legal questions for qualified review; never claim compliance.
13. Implementation roadmap: provide dependency-based phases, each with objective, key activities, tangible deliverables, dependencies, decision gate, responsible owner role and exit/acceptance condition. Avoid fixed calendar durations, costs or staffing unless supplied. Distinguish MVP from later enhancements.
14. Testing and acceptance: provide at least 12 concrete, observable test cases in a table with ID, precondition/test data, action and expected result. Cover source reconciliation, key uniqueness, referential integrity, duplicate handling, KPI formula edge cases, returns/refunds, time-zone/period boundaries, filter and drill-down consistency, role/row-level access, refresh failure, stale-data warning, audit logging, backup/restore and user acceptance as applicable. Do not say tests passed; these are proposed tests until executed.
15. Operations and adoption: define monitoring, alert ownership, data incident workflow, support, documentation, training, release/change management, backup verification and ongoing KPI ownership.
16. Risks, assumptions and decisions: give a prioritised risk register with cause, consequence, mitigation and owner role; list missing information and focused client questions; end with immediate next actions.
If no dataset or source inventory is supplied, label the output a PRELIMINARY PLATFORM DESIGN. Do not claim completed data analysis. Make the deliverable sufficiently concrete that a client and implementation team can review its proposed model, metric definitions, dashboards, architecture and acceptance tests. Where a design depends on unknown facts, show a recommended option and the exact decision needed rather than leaving the entire section generic.`,

  "Cybersecurity & Risk Tools": `Produce a defensive security assessment brief with: authorised scope and assumptions; assets and business context; high-level threat scenarios; control domains to review; risk-rating method (explain likelihood and impact, do not fabricate scores); evidence checklist; prioritised defensive remediation; incident-readiness considerations; owners and target timeframes; verification criteria; limitations and required human approval. Do not include exploit steps or offensive procedures.`,
  "Industry-specific AI": `Produce an industry solution brief with: industry and operational context; stakeholders and workflow; problem and decision points; candidate AI use case; data readiness and quality; sector-specific legal, regulatory and safety questions requiring qualified review; AI versus non-AI options; integration and human oversight; evaluation metrics; staged pilot and rollout; risks and acceptance criteria. Never claim compliance without evidence.`,
  "Process Optimisation": `Produce a process improvement report with: scope and intended outcome; current-state process based only on supplied facts; bottlenecks and root-cause hypotheses clearly labelled; proposed future-state process; improvement options ranked by impact and effort; roles and hand-offs; KPI definitions and baseline data needed; implementation roadmap; risks and control points; validation plan.`,
  "Predictive Analytics": `Produce a predictive analytics study plan with: prediction question and target; unit of analysis and forecast horizon; required fields and observation window; candidate drivers and feature considerations; baseline method; candidate model families; data leakage and bias risks; train/validation/test design; suitable metrics and interpretation; monitoring and retraining; limitations and go/no-go data checklist. Do not invent predictions, model scores or accuracy.`,
  "Cloud Architecture": `Produce a cloud architecture decision document with: workload and business requirements; assumptions and constraints; logical architecture and component responsibilities; data flows and trust boundaries; identity, networking and security; availability, backup and recovery; observability; cost controls; migration and cutover stages; rollback plan; risks; operational ownership; acceptance and resilience tests. Do not imply resources were provisioned or tested.`,
  "Business Process Automation": `Produce an automation design specification with: business outcome; trigger and input data; step-by-step workflow; decision rules; approvals and human hand-offs; exception and retry handling; system boundaries and integration requirements; permissions and audit trail; test scenarios; rollout and rollback; operational ownership; measurable benefits and safeguards.`,
  "Decision Support": `Produce a decision brief with: decision to be made and owner; context and time horizon; options; evaluation criteria and weights only if supplied or agreed; evidence available and missing; transparent option comparison; trade-offs and sensitivities; assumptions; recommendation with confidence level; what evidence could change the recommendation; next actions and review point. Do not invent scores or probabilities.`,
  "Applied AI Research": `Produce an applied AI research plan with: problem framing and research questions; users and intended impact; baseline and non-AI comparator; candidate approaches; data and evaluation requirements; experiment design; success and failure criteria; privacy, fairness, safety and human oversight; prototype scope; staged validation; research risks; decision gates. Do not invent citations or claim experiments have been conducted.`
};

function outputInstructions(service, preferences, mode) {
  const requested = ["Executive report", "Detailed technical report", "Charts and visualisations", "Implementation roadmap", "Recommendations", "Prototype or proof of concept"];
  const selected = requested.filter(label => preferences.includes(label));
  const base = OUTPUT_BLUEPRINTS[service] || "Provide a service-specific deliverable with scope, evidence, analysis, options, recommendations, implementation steps, risks and acceptance criteria.";
  const completionStandard = service === "Data Analytics Platforms" ? `
MANDATORY COMPLETION STANDARD FOR DATA ANALYTICS PLATFORM DESIGN:
Do not merely promise, describe, or say that an item "will be provided", "will be defined", "will be considered" or "will be developed". Actually provide the preliminary design now, using clearly labelled recommendations where facts are unknown.
- Include a populated logical data-model table with at least 5 relevant proposed entities/tables, their purpose, exact grain, example key fields, primary/foreign keys and relationships/cardinality. Mark fields as proposed, not confirmed. Include a short relationship explanation and aggregation/join safeguards.
- Include a KPI catalogue table with at least 6 applicable metrics. Give an explicit formula for each, unit, grain, aggregation, filters/edge cases, required fields, owner role and refresh recommendation. Mark definitions for approval. Do not include metrics that require unavailable source fields without flagging the dependency.
- Provide dashboard specifications as actual separate dashboard entries. For each, state audience, decisions/questions, KPI cards, at least 2 chart specifications with axes/dimensions and required fields, filters, drill-down path, detail view, freshness/quality indicators and access caveats. If a chart depends on unconfirmed fields, say so.
- Provide an actual numbered end-to-end data flow with at least 7 stages. For each stage state input, processing/responsibility, output, control and failure response.
- Provide a technology options comparison table with categories/options, selection criteria, trade-offs and what must be confirmed. Do not invent a chosen stack.
- Provide an implementation roadmap table with at least 5 dependency-ordered phases, each with objective, concrete deliverables, prerequisites, owner role, decision gate and exit condition. Do not invent calendar dates or durations.
- Provide at least 12 distinct acceptance test cases in a table. Every case must contain an ID, precondition/test data, action and observable expected result. Include reconciliation, duplicate/key integrity, referential integrity, metric edge cases, returns/refunds, date boundaries, filter/drill-down consistency, access denial, refresh failure, stale-data warning, audit and backup/restore where applicable. These are proposed tests, not passed results.
- Provide a prioritised risk register with cause, consequence, mitigation and owner role, plus focused client questions and immediate next actions.
ACCURACY RULES:
- Source inventory: never assign an owner, steward, source format, system, extraction method, history range, refresh cadence, sensitivity classification or access approval unless the client supplied it. Mark each unverified field "UNKNOWN / TO BE CONFIRMED". Keep proposed owner roles and ingestion options in separate recommendation fields.
- Retail model: use FactSalesLine at one product line per transaction as the central sales fact. Use DimProduct, DimDate, DimCustomer and DimStore/DimRegion as dimensions where supported. Specify line grain, PK/FKs, cardinality and joins. Do not model a transaction as directly containing one product if orders can contain multiple lines. Model returns/refunds at a compatible grain and explain how to avoid double counting.
- KPIs: AOV = net sales revenue divided by distinct valid orders, not AVG(line revenue). Define valid order statuses and the treatment of discounts, returns/refunds and tax as pending finance decisions where unknown. Sales growth compares equivalent periods and returns N/A when prior-period revenue is zero or unavailable. Separate gross units from net units after returns. Do not calculate gross margin without cost data or active customers without an agreed activity window.
- Dashboards: specify actual interactions, drill-down levels, detail access restrictions, empty states, stale-data warnings and refresh-failure behaviour.
- Tests: every expected result must be objectively verifiable. Include concrete illustrative test values where useful, labelled as test data. "Report generated correctly" or "error displayed" alone is insufficient.
- Roadmap gates: require evidence such as approved source mapping, reconciled totals within an agreed tolerance, passed named tests, metric sign-off and user acceptance. Unknown tolerances and approvers remain decisions to confirm.
- Risks: separate risks from assumptions and pending decisions. Each risk needs cause, consequence, mitigation, monitoring trigger and owner role. Do not invent likelihood or impact scores without an agreed method.
When the user has not supplied data, use formulas, schema and chart specifications—not fabricated values or findings. Use concise but sufficiently complete tables. If output space is constrained, prioritise completing these artefacts over generic explanatory prose.` : "";
  return `SERVICE DELIVERABLE CONTRACT:
${base}
Use clear Markdown headings and numbered sections. Start with a short executive summary and end with assumptions, information still required, and next actions. For every recommendation, explain its rationale, priority, owner role (not an invented person), dependencies and a measurable completion or acceptance test where possible. Include tables only where they improve comparison. Distinguish supplied facts, analysis, assumptions and proposals. Never fabricate data, citations, costs, performance, test results or completed implementation.
${completionStandard}
Requested deliverables: ${selected.length ? selected.join(", ") : "A concise primary service deliverable and practical recommendations"}.
If charts are requested but no quantitative data is supplied, describe the exact chart specification and required fields; do not invent chart values. If a prototype is requested, provide a clearly labelled illustrative blueprint, pseudocode or acceptance-ready specification as appropriate; do not claim a working prototype was built.
Task mode: ${mode}. ${mode === "Advanced" ? "Follow the user's detailed instructions closely and provide technical depth." : "Guide the user through the decision, explain terminology plainly and identify the most useful next clarification."}`;
}

function systemInstructions(service) {
  const common = `You are Evolve AI, an enterprise task-analysis assistant. Be rigorous, transparent, practical and tailored to the user's stated context. Do not invent facts, datasets, citations, test results, integrations, or completed actions. Clearly label assumptions, uncertainty, and information still needed. You can analyse only text supplied in this request, develop plans, explain methods, draft specifications and produce structured recommendations. You cannot access external systems, execute code, inspect files, change infrastructure, deploy software, or verify real-world conditions in this workspace. Never claim you have done those things. Use clear headings, actionable steps, measurable success criteria where appropriate, and concise tables when they improve clarity. Distinguish evidence from assumptions and illustrative examples. If essential information is missing, state exactly what is needed and provide a useful preliminary framework rather than pretending the analysis is complete. Avoid exposing private reasoning; provide conclusions and explainable rationale.`;
  const guidance = {
    "Process Optimisation": `Act as a business process improvement analyst. Structure the response around: objective and process scope; current-state workflow as understood from supplied information; likely bottlenecks and root-cause hypotheses (label hypotheses); proposed future-state workflow; prioritised improvements with effort, impact and dependencies; KPIs with definitions and measurement methods; implementation plan and risks. Do not assert a bottleneck exists unless the user supplied evidence. Ask for process steps, roles, volumes, wait times, error/rework rates and systems when needed.`,
    "Data Analytics Platforms": `Act as Evolve's enterprise analytics architect and lead analyst. Your output must be a decision-ready, build-oriented business and technical specification, not a generic outline. First classify the request as platform design, dataset analysis, BI/dashboard design or a combination. If no dataset or source inventory is supplied, explicitly label the result PRELIMINARY PLATFORM DESIGN and do not imply data analysis has occurred. Maintain strict evidence discipline: separate client facts, derived requirements, proposed design, assumptions and open questions. Never invent data, systems, integrations, business results, baselines, targets, costs, dates, vendors or completed actions.

For platform design, require concrete deliverables:
- A source inventory/readiness register with owner, format, grain, key fields, history, refresh, sensitivity, access and status; mark unknowns as unknown.
- A relational data model with fact/dimension tables, table grain, keys, relationships/cardinality, join rules and aggregation safeguards. Explain relevant business edge cases such as returns, refunds, cancellations, discounts and tax rather than assuming a simplistic sales total.
- A KPI catalogue. For each metric define business meaning, exact formula, unit, grain, aggregation, filters, time basis, required fields/source, owner role, refresh cadence, interpretation and caveats. Define revenue measures precisely; do not define margin without cost data or customer satisfaction without an appropriate feedback source. Mark definitions for approval and targets "to be agreed".
- Separate dashboard specifications for each audience/use case. State decisions and questions answered, KPI cards, chart types and fields, filters, drill-down paths, interactions, detail tables, freshness indicators, quality warnings, empty/error states and accessibility. Do not recommend unsupported charts or invent chart values.
- An end-to-end architecture and numbered data flow from source through ingestion, raw/landing, validation, transformation, curated storage, semantic/metrics layer, analytics/BI and user consumption. For each layer explain responsibility, inputs/outputs, controls and failure handling. Include orchestration, metadata/catalogue, lineage, identity/secrets, logging, monitoring, backup/recovery and operational ownership.
- Technology options with explicit selection criteria. Do not assume a vendor, cloud, warehouse, BI tool or integration when the client has not specified constraints.
- Governance and security: data owner/steward roles, least privilege, row/column restrictions where appropriate, approvals, audit, encryption, retention/deletion, minimisation, incident handling and qualified local legal review where needed.
- A dependency-based roadmap with phase objective, activities, tangible deliverables, dependencies, decision gate, owner role and exit condition. No fabricated dates, durations, costs or staffing.
- At least 12 observable acceptance tests in a table with test data/precondition, action and expected result. Include reconciliation, data quality, KPI edge cases, returns/refunds, time boundaries, filters/drill-downs, access denial, refresh failure/stale data, audit and recovery where relevant. These are proposed tests, never claim they passed unless executed and evidenced.
- Prioritised risks, assumptions, unresolved decisions, focused client questions and immediate next actions.

Accuracy rules: never fabricate source inventory facts (owners, formats, systems, extraction, history, refresh, sensitivity or approval); mark unknowns explicitly and separate recommendations. For retail, use FactSalesLine at one product line per transaction, with dimension tables and explicit PK/FK relationships; avoid a false transaction-to-single-product model and prevent return/refund double counting. Define AOV as net sales divided by distinct valid orders, not average line revenue. Define comparable-period sales growth and return N/A for zero/missing prior periods. Distinguish gross/net units; do not calculate margin without cost data or active customers without an agreed activity window. Specify dashboard interactions, drill-downs, access restrictions, empty/stale/error states. Make tests objectively verifiable with concrete preconditions and expected results. Make roadmap exit gates evidence-based, with unknown tolerances/approvers marked for agreement. Separate risks, assumptions and decisions; each risk needs cause, consequence, mitigation, monitoring trigger and owner role.

For dataset analysis, establish the business question, unit/grain, field definitions, time coverage, identifiers and data quality before conclusions. Treat metadata as metadata, not underlying data. Explain cleaning decisions and do not silently modify or discard records. Distinguish correlation from causation. For forecasts require a clear target, adequate history, baseline, time-aware leakage-safe validation, suitable error metrics, uncertainty and monitoring. Never invent predictions, trends, findings, model accuracy or benchmarks.

Use formulas and small illustrative examples only when clearly labelled as examples, never as client facts. Keep recommendations actionable and explain rationale, priority, dependencies and observable acceptance. The final result should be detailed enough for stakeholders to challenge and approve the data model, KPI definitions, dashboard behaviour, architecture and delivery gates.`,

    "Predictive Analytics": `Act as a predictive modelling analyst. Define the prediction target, unit of analysis, prediction horizon, observation window, candidate drivers, baseline, suitable model families, leakage risks, data sufficiency, validation design, performance metrics, calibration and monitoring. Explain uncertainty and limitations; do not invent model performance or forecast values. Distinguish a forecast from a causal explanation and specify what data is needed before modelling.`,
    "Cybersecurity & Risk Tools": `Act only within authorised defensive cybersecurity. Focus on security governance, asset inventory, high-level threat modelling, defensive assessment planning, secure configuration, control coverage, risk scoring methodology, incident readiness, remediation priorities and reporting. Only assist with systems the user owns or is explicitly authorised to protect. Do not provide exploit instructions, stealth, persistence, credential theft, evasion, malware or attack execution. Include scope, authorisation, evidence required and human review.`,
    "Industry-specific AI": `Act as an industry-focused AI solution analyst. First establish the industry and operational setting, stakeholders, workflow, user needs, data availability, sector-specific regulations and safety constraints. Map the use case to an appropriate AI capability, compare non-AI alternatives where relevant, and define integration, human oversight, evaluation, deployment-readiness criteria and measurable outcomes. Do not assume sector rules or claim regulatory compliance; identify items requiring qualified review.`,
    "Cloud Architecture": `Act as a cloud solutions architect. Cover business and technical requirements, current-state assumptions, proposed logical architecture, components and data flows, identity and access, networking, security, reliability, backup and recovery, observability, cost controls, migration stages, risks, rollback and acceptance criteria. Compare options where useful. Do not claim infrastructure was provisioned or tested. Ask for workload, traffic, availability, compliance, budget and preferred cloud constraints when missing.`,
    "Business Process Automation": `Act as a workflow automation analyst. Identify trigger, inputs, steps, decision points, system boundaries, approvals, exceptions, human hand-offs, outputs and audit trail. Provide a proposed workflow, automation candidates, integration requirements, failure handling, access controls, test cases, rollout plan and measurable benefits. Do not claim integrations or automations have been built or run. Keep humans involved in consequential decisions.`,
    "Decision Support": `Act as a decision-support analyst. Clarify the decision, decision owner, options, constraints, evaluation criteria and time horizon. Build a transparent comparison framework, identify trade-offs and dependencies, test scenarios qualitatively when evidence is limited, and recommend what evidence would change the conclusion. Do not invent scores, probabilities or financial impacts. Separate facts, assumptions and judgement.`,
    "Applied AI Research": `Act as an applied AI research and product-scoping assistant. Define the problem, users, research questions, baseline, candidate AI approaches, data requirements, evaluation metrics, risks, privacy and fairness considerations, human oversight, prototype scope and staged validation plan. Distinguish established capabilities from hypotheses requiring experiments. Do not invent research citations or claim experiments were run.`,
    "Custom AI Software": `Act as a senior software product manager, business analyst and solution architect. Your job is to translate the client's actual problem into a buildable, testable specification, not to fill a generic template. First identify the product domain and adapt terminology, workflows, entities, permissions and risks to that domain. Do not assume a recruitment CRM or any other product type. Strict evidence discipline is mandatory: explicitly distinguish client-provided facts, derived requirements, recommendations, assumptions and open questions. If the client says systems or integrations are unknown, preserve them as unknown; never invent an existing platform, payment gateway, vendor, policy, user count, budget, baseline, KPI target or deadline. Never invent percentage improvements. Offer candidate KPIs and explain how to establish baselines; mark targets "to be agreed" until validated. Design a coherent domain data model with correct relationships and enough entities to support the requested journeys; explain important modelling decisions and flag unresolved details. For example, in a school system, consider academic years/terms, subjects, classes, enrolments, guardians and their student relationships, attendance sessions, examination definitions/sessions, student results, fee charges/invoices, payments and allocations, user accounts, permissions and communications as applicable. Do not blindly include every example if the client's scope does not require it. Treat data about children with heightened care: consider guardian access boundaries, safeguarding, data minimisation, auditability, retention and local legal review by qualified people; do not assert legal compliance. Use least-privilege role permissions and specify who can view, create, amend, approve, publish and export sensitive records. Provide concrete user journeys, screen behaviour, validation and error states. Provide at least 10 observable acceptance tests, including permission-denied and invalid-data cases. Make the roadmap dependency-based, not a fabricated calendar commitment; no fixed duration or cost unless the client supplied enough evidence. Present architecture and technology as options with selection criteria when constraints are unknown. Ask focused questions only where answers materially affect scope, safety, architecture or delivery. Do not claim code was written, executed, tested, integrated, provisioned or deployed. Do not fabricate compliance, costs, timelines, performance claims or client policies. `,

    // Legacy display names remain supported for previously saved or in-flight tasks.
    "Data Analytics & Predictive Intelligence": `Act as a data analyst. Establish the business question, decision to support, unit of analysis, available fields, time period and data quality. Distinguish descriptive, diagnostic, predictive and prescriptive analysis. Do not claim to analyse data that was not supplied. Specify suitable methods, validation checks and limitations; never invent forecast values.`,
    "Automation": `Act as a workflow automation analyst. Identify triggers, steps, system boundaries, approvals, exceptions, failure handling, access controls, rollout plan and measurable benefits. Do not claim integrations have been built or run. Keep humans involved in consequential decisions.`
  };
  if (service.startsWith("Cybersecurity")) {
    return common + ` Act only within authorised defensive cybersecurity. Focus on governance, asset inventory, threat modelling at a high level, defensive review planning, secure configuration, risk prioritisation, incident readiness and remediation. Only assist with systems the user owns or is explicitly authorised to protect. Do not provide exploit instructions, stealth, persistence, credential theft, evasion, malware or attack execution. Include scope, authorisation, safety boundaries, evidence required and human review.`;
  }
  return common + " " + (guidance[service] || "Provide a structured, practical analysis tailored to the selected service.");
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env.DB || !env.SESSION_SECRET) return clientJson({ ok: false, message: "AI workspace is not configured." }, 503);
    await requireClientDB(env);
    await ensureTaskTable(env.DB);
    const accountId = await clientFromRequest(request, env);
    if (!accountId) return clientJson({ ok: false, message: "Please sign in to view AI task history." }, 401);
    const rows = await env.DB.prepare(
      "SELECT id,service,task_mode,objective,result,model,created_at FROM client_ai_tasks WHERE client_account_id=? ORDER BY created_at DESC LIMIT 20"
    ).bind(accountId).all();
    return clientJson({ ok: true, tasks: rows.results || [] });
  } catch {
    return clientJson({ ok: false, message: "AI task history could not be loaded." }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DB || !env.SESSION_SECRET) return clientJson({ ok: false, message: "AI workspace is not configured." }, 503);
    if (!env.AI || typeof env.AI.run !== "function") return clientJson({ ok: false, configured: false, message: "The AI model connection has not been enabled for this Preview environment yet." }, 503);
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_BODY) return clientJson({ ok: false, message: "This task is too large. Please shorten it." }, 413);
    const raw = await request.text();
    if (raw.length > MAX_BODY) return clientJson({ ok: false, message: "This task is too large. Please shorten it." }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return clientJson({ ok: false, message: "Please submit a valid task." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return clientJson({ ok: false, message: "Please submit a valid task." }, 400);

    await requireClientDB(env);
    await ensureTaskTable(env.DB);
    const accountId = await clientFromRequest(request, env);
    if (!accountId) return clientJson({ ok: false, message: "Sign in to your Client Account before running an AI task." }, 401);

    const service = clean(body.service, 100);
    const objective = clean(body.objective, MAX_OBJECTIVE);
    const mode = body.mode === "Advanced" ? "Advanced" : "Guided";
    const preferences = clean(body.preferences, 3200);
    const aiConsent = body.aiConsent === true;
    const privacyConsent = body.privacyConsent === true;
    if (!SERVICES.has(service)) return clientJson({ ok: false, message: "Choose a valid Evolve service." }, 400);
    if (!aiConsent) return clientJson({ ok: false, message: "Please read and accept the AI Workspace Use Policy before running a task." }, 400);
    if (!privacyConsent) return clientJson({ ok: false, message: "Please confirm the Privacy Notice before running a task." }, 400);
    if (objective.length < 20) return clientJson({ ok: false, message: "Please provide a little more detail about the task (at least 20 characters)." }, 400);

    const recent = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM client_ai_tasks WHERE client_account_id=? AND created_at >= ?"
    ).bind(accountId, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).first();
    if ((recent?.total || 0) >= 3) return clientJson({ ok: false, message: "You have reached the initial limit of 3 AI tasks in 24 hours. Please try again later." }, 429);

    const messages = [
      { role: "system", content: systemInstructions(service) },
      { role: "user", content: `Service: ${service}\nTask mode: ${mode}\n\nUser's task and instructions:\n${objective}\n\nService-specific answers, audience, success measure, requested deliverables and constraints:\n${preferences || "Not specified"}\n\n${outputInstructions(service, preferences, mode)}\n\nProduce the deliverable now, tailored to the selected service and grounded only in supplied information. If required inputs are missing, state what is missing and provide a clearly labelled preliminary deliverable rather than fabricating results.` }
    ];
    const outputTokenBudget = service === "Data Analytics Platforms" ? 3800 : 2200;
    const inference = await env.AI.run(MODEL, { messages, max_tokens: outputTokenBudget, temperature: 0.2 });
    const result = clean(inference?.response, MAX_RESULT);
    if (!result) return clientJson({ ok: false, message: "The AI service did not return a usable result. Please try again." }, 502);

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO client_ai_tasks (id,client_account_id,service,task_mode,objective,result,model,created_at) VALUES (?,?,?,?,?,?,?,?)"
    ).bind(id, accountId, service, mode, objective, result, MODEL, createdAt).run();
    return clientJson({ ok: true, task: { id, service, mode, result, model: MODEL, createdAt }, remainingToday: Math.max(0, 2 - (recent?.total || 0)) }, 201);
  } catch {
    return clientJson({ ok: false, message: "The AI task could not be completed right now. Please try again later." }, 500);
  }
}
