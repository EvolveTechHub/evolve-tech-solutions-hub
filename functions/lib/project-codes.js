const SERVICE_CANONICAL = new Map([
  ["Data Analytics & Predictive Intelligence", "Data Analytics Platforms"],
  ["Cybersecurity (Authorised Defensive Work)", "Cybersecurity & Risk Tools"],
  ["Automation", "Business Process Automation"]
]);

const SERVICE_PREFIXES = new Map([
  ["Custom AI Software", "CAI"],
  ["Data Analytics Platforms", "DA"],
  ["Cybersecurity & Risk Tools", "CYB"],
  ["Industry-specific AI", "IS"],
  ["Process Optimisation", "PO"],
  ["Predictive Analytics", "PA"],
  ["Cloud Architecture", "CLD"],
  ["Business Process Automation", "AUT"],
  ["Decision Support", "DS"],
  ["Applied AI Research", "AIR"]
]);

function prefixFor(service) {
  return SERVICE_PREFIXES.get(String(service || "").trim()) || "EV";
}

async function allocate(DB, service) {
  const rawKey = String(service || "Other Evolve Service").trim().slice(0, 160);
  const key = SERVICE_CANONICAL.get(rawKey) || rawKey;
  const prefix = prefixFor(key);
  const row = await DB.prepare(
    "INSERT INTO client_project_counters(service_key,next_number) VALUES(?,1) ON CONFLICT(service_key) DO UPDATE SET next_number=next_number+1 RETURNING next_number"
  ).bind(key).first();
  const number = Number(row?.next_number || 1);
  return prefix + String(number).padStart(5, "0");
}

export async function ensureProjectCodes(DB) {
  await DB.prepare("CREATE TABLE IF NOT EXISTS client_project_counters (service_key TEXT PRIMARY KEY,next_number INTEGER NOT NULL)").run();
  const columns = await DB.prepare("PRAGMA table_info(client_projects)").all();
  if (!(columns.results || []).some(column => column.name === "project_code")) {
    await DB.prepare("ALTER TABLE client_projects ADD COLUMN project_code TEXT").run();
  }
  await DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_client_projects_project_code ON client_projects(project_code) WHERE project_code IS NOT NULL").run();

  const missing = await DB.prepare("SELECT id,service FROM client_projects WHERE project_code IS NULL OR project_code='' ORDER BY created_at ASC,id ASC").all();
  for (const project of missing.results || []) {
    const code = await allocate(DB, project.service);
    await DB.prepare("UPDATE client_projects SET project_code=? WHERE id=? AND (project_code IS NULL OR project_code='')").bind(code, project.id).run();
  }
}

export async function allocateProjectCode(DB, service) {
  return allocate(DB, service);
}
