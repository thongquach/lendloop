// Imports the LendLoop credentials and workflows into n8n and publishes them.
// Safe to run again: the same ids are overwritten, and a running n8n picks the change up.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const env = process.env;
const n8n = env.N8N_BIN || "n8n";
const workflowDir = fileURLToPath(new URL("../n8n/workflows", import.meta.url));

function required(name) {
  const value = env[name]?.trim();
  if (!value) {
    console.error(`Missing environment variable ${name}`);
    process.exit(1);
  }
  return value;
}

const c2n = required("CONVEX_TO_N8N_SECRET");
const n2c = required("N8N_TO_CONVEX_SECRET");
required("N8N_ENCRYPTION_KEY");
const placeholders = {
  __CONVEX_SITE_URL__: required("CONVEX_SITE_URL_FOR_N8N").replace(/\/+$/, ""),
  __MAIL_FROM__: required("MAIL_FROM"),
  __OPERATOR_EMAIL__: required("OPERATOR_EMAIL"),
};

const credentials = [
  {
    id: "lendloopC2nHmac1",
    name: "LendLoop Convex to n8n HMAC",
    type: "crypto",
    data: { hmacSecret: c2n },
  },
  {
    id: "lendloopN2cHmac1",
    name: "LendLoop n8n to Convex HMAC",
    type: "crypto",
    data: { hmacSecret: n2c },
  },
  {
    id: "lendloopSmtp0001",
    name: "LendLoop SMTP",
    type: "smtp",
    data: {
      host: required("SMTP_HOST"),
      port: Number(required("SMTP_PORT")),
      secure: env.SMTP_SECURE === "true",
      user: env.SMTP_USER ?? "",
      password: env.SMTP_PASSWORD ?? "",
    },
  },
];

const run = (...args) => execFileSync(n8n, args, { stdio: "inherit" });
// mkdtemp creates the directory readable by this user only.
const temp = mkdtempSync(join(tmpdir(), "lendloop-"));

try {
  const credentialFile = join(temp, "credentials.json");
  writeFileSync(credentialFile, JSON.stringify(credentials), { mode: 0o600 });
  run("import:credentials", `--input=${credentialFile}`);
  rmSync(credentialFile);

  const ids = [];
  for (const file of readdirSync(workflowDir).filter((name) => name.endsWith(".json"))) {
    let text = readFileSync(join(workflowDir, file), "utf8");
    for (const [placeholder, value] of Object.entries(placeholders)) {
      // Escaped, because the placeholder sits inside a JSON string.
      text = text.replaceAll(placeholder, () => JSON.stringify(value).slice(1, -1));
    }
    const target = join(temp, file);
    writeFileSync(target, text);
    ids.push(JSON.parse(text).id);
    run("import:workflow", `--input=${target}`);
  }
  for (const id of ids) run("publish:workflow", `--id=${id}`);
  console.log(`LendLoop: ${ids.length} workflows imported and published.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
