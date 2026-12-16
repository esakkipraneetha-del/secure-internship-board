const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../server");

let server;
let baseUrl;

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("Secure Internship Board API", () => {
  it("returns seeded internships and security headers", async () => {
    const res = await fetch(`${baseUrl}/api/internships`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");

    const json = await res.json();
    assert.equal(json.success, true);
    assert.ok(Array.isArray(json.data) && json.data.length >= 1);
  });

  it("rejects invalid application payloads with 400", async () => {
    const res = await fetch(`${baseUrl}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicantName: "A", email: "bad-email" })
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.equal(json.success, false);
  });

  it("creates a valid application with 201", async () => {
    const res = await fetch(`${baseUrl}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        internshipId: 1,
        applicantName: "Praneetha",
        email: "praneetha@example.com",
        portfolioUrl: "https://github.com/esakkipraneetha-del",
        note: "Excited to contribute to accessible frontend features."
      })
    });
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.ok(json.data.id > 0);
  });
});
