const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const publicDir = path.join(rootDir, "public");
const outDir = path.join(rootDir, "dist-student");

const apiBaseUrl = (process.env.QUIZ_API_BASE || "").trim().replace(/\/+$/, "");
const studentPortalUrl = (process.env.STUDENT_PORTAL_URL || "").trim().replace(/\/+$/, "");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "css"), { recursive: true });
fs.mkdirSync(path.join(outDir, "js"), { recursive: true });

const filesToCopy = [
  "index.html",
  path.join("css", "styles.css"),
  path.join("js", "common.js"),
  path.join("js", "student.js")
];

for (const relPath of filesToCopy) {
  fs.copyFileSync(path.join(publicDir, relPath), path.join(outDir, relPath));
}

const configContent = `// Generated for Student Portal static deployment
window.QUIZ_CONFIG = {
  apiBaseUrl: ${JSON.stringify(apiBaseUrl)},
  studentPortalUrl: ${JSON.stringify(studentPortalUrl)}
};
`;

fs.writeFileSync(path.join(outDir, "js", "config.js"), configContent, "utf8");

console.log(`Built student-only bundle in ${outDir}`);
console.log(`  apiBaseUrl: ${apiBaseUrl || "(not set — pass ?api=https://... or set QUIZ_API_BASE)"}`);
