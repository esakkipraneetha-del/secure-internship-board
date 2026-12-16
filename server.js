const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const db = require("./db");

const PUBLIC_DIR = path.join(__dirname, "public");

function createRateLimiter({ windowMs = 60_000, maxRequests = 60 } = {}) {
  const hits = new Map();

  return function checkRateLimit(ip) {
    const now = Date.now();
    const record = hits.get(ip);

    if (!record || now > record.resetAt) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      return { allowed: true, remaining: maxRequests - 1 };
    }

    if (record.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    record.count += 1;
    return { allowed: true, remaining: maxRequests - record.count };
  };
}

const apiRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 120 });

function applySecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self'; script-src 'self'"
  );
}

function sendJson(res, status, payload) {
  applySecurityHeaders(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendError(res, status, code, message, details = null) {
  sendJson(res, status, {
    success: false,
    error: {
      code,
      message,
      ...(details ? { details } : {})
    }
  });
}

function validateApplication(body) {
  const errors = [];
  if (!body || typeof body !== "object") {
    return ["Request body must be a JSON object"];
  }

  const internshipId = Number(body.internshipId);
  if (!Number.isInteger(internshipId) || internshipId <= 0) {
    errors.push("Valid internshipId is required");
  }

  const applicantName = typeof body.applicantName === "string" ? body.applicantName.trim() : "";
  if (applicantName.length < 2 || applicantName.length > 80) {
    errors.push("applicantName must be between 2 and 80 characters");
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    errors.push("Valid email address is required");
  }

  const portfolioUrl = typeof body.portfolioUrl === "string" ? body.portfolioUrl.trim() : "";
  let validUrl = false;
  try {
    const parsed = new URL(portfolioUrl);
    validUrl = parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    validUrl = false;
  }
  if (!validUrl) {
    errors.push("portfolioUrl must be a valid http or https URL");
  }

  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length < 10 || note.length > 500) {
    errors.push("note must be between 10 and 500 characters");
  }

  return errors;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function serveStaticFile(res, filePath) {
  const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8"
  };
  const ext = path.extname(filePath);
  const contentType = mimeTypes[ext] || "application/octet-stream";

  fs.readFile(filePath, (err, content) => {
    if (err) {
      sendError(res, 404, "NOT_FOUND", "Asset not found");
      return;
    }
    applySecurityHeaders(res);
    res.writeHead(200, { "Content-Type": contentType });
    res.end(content);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;

    if (pathname.startsWith("/api/")) {
      const clientIp = req.socket.remoteAddress || "unknown";
      const rate = apiRateLimiter(clientIp);
      if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSec));
        return sendError(res, 429, "RATE_LIMIT_EXCEEDED", "Too many requests. Please try again later.");
      }

      if (req.method === "GET" && pathname === "/api/internships") {
        const search = (reqUrl.searchParams.get("search") || "").trim().toLowerCase();
        const domain = (reqUrl.searchParams.get("domain") || "all").trim();

        const conditions = [];
        const params = [];

        if (domain && domain.toLowerCase() !== "all") {
          conditions.push("LOWER(domain) = LOWER(?)");
          params.push(domain);
        }

        if (search) {
          conditions.push("(LOWER(role) LIKE ? OR LOWER(company) LIKE ? OR LOWER(location) LIKE ?)");
          const pattern = `%${search}%`;
          params.push(pattern, pattern, pattern);
        }

        const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
        const rows = db
          .prepare(`SELECT * FROM internships ${whereSql} ORDER BY id ASC`)
          .all(...params);

        return sendJson(res, 200, { success: true, data: rows });
      }

      if (req.method === "POST" && pathname === "/api/applications") {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return sendError(res, 400, "INVALID_REQUEST", err.message || "Invalid request payload");
        }

        const errors = validateApplication(body);
        if (errors.length > 0) {
          return sendError(res, 400, "VALIDATION_ERROR", "Application validation failed", errors);
        }

        const internshipId = Number(body.internshipId);
        const internship = db
          .prepare("SELECT id, role FROM internships WHERE id = ?")
          .get(internshipId);

        if (!internship) {
          return sendError(res, 404, "NOT_FOUND", "Selected internship does not exist");
        }

        const result = db
          .prepare(
            `INSERT INTO applications (internship_id, applicant_name, email, portfolio_url, note)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(
            internshipId,
            body.applicantName.trim(),
            body.email.trim(),
            body.portfolioUrl.trim(),
            body.note.trim()
          );

        return sendJson(res, 201, {
          success: true,
          data: {
            id: Number(result.lastInsertRowid),
            internshipId,
            role: internship.role,
            applicantName: body.applicantName.trim()
          }
        });
      }

      return sendError(res, 404, "ROUTE_NOT_FOUND", "API endpoint not found");
    }

    if (req.method === "GET") {
      if (pathname === "/") {
        return serveStaticFile(res, path.join(PUBLIC_DIR, "index.html"));
      }
      const safeRel = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "");
      const candidate = path.join(PUBLIC_DIR, safeRel);
      if (candidate.startsWith(PUBLIC_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return serveStaticFile(res, candidate);
      }
    }

    return sendError(res, 404, "NOT_FOUND", "Page not found");
  });
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  createServer().listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}

module.exports = { createServer, validateApplication };
