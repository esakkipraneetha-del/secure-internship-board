const { DatabaseSync } = require("node:sqlite");
const path = require("path");

const dbPath = process.env.DB_PATH || path.join(__dirname, "board.db");
const db = new DatabaseSync(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS internships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    company TEXT NOT NULL,
    domain TEXT NOT NULL,
    location TEXT NOT NULL,
    duration TEXT NOT NULL,
    stipend TEXT NOT NULL,
    summary TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    internship_id INTEGER NOT NULL,
    applicant_name TEXT NOT NULL,
    email TEXT NOT NULL,
    portfolio_url TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (internship_id) REFERENCES internships(id)
  );
`);

const countRow = db.prepare("SELECT COUNT(*) AS count FROM internships").get();

if (countRow.count === 0) {
  const insert = db.prepare(`
    INSERT INTO internships (role, company, domain, location, duration, stipend, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const seedRows = [
    [
      "Frontend Developer Intern",
      "BrightWave Labs",
      "Frontend",
      "Remote",
      "3 Months",
      "$600 / mo",
      "Build responsive UI components with semantic HTML, CSS, and JavaScript."
    ],
    [
      "Backend API Intern",
      "CloudLedger Systems",
      "Backend",
      "Bengaluru / Hybrid",
      "6 Months",
      "$750 / mo",
      "Build secure REST APIs, validate inputs, and work with relational databases."
    ],
    [
      "Data Analytics Intern",
      "MetricPulse",
      "Data",
      "Remote",
      "3 Months",
      "$550 / mo",
      "Analyze datasets, filter records, and prepare summary reports."
    ],
    [
      "UI/UX Design Intern",
      "CraftGrid Studio",
      "Design",
      "Chennai / Remote",
      "4 Months",
      "$500 / mo",
      "Design accessible interfaces, wireframes, and reusable UI patterns."
    ]
  ];

  for (const row of seedRows) {
    insert.run(...row);
  }
}

module.exports = db;
