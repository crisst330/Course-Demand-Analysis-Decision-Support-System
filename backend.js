import "dotenv/config";
import express from "express";
import session from "express-session";
import process from 'process';
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.join(__dirname, "frontend");

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error("Set SESSION_SECRET in .env (at least 32 characters).");
}

const db = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 5,
});

app.use(express.json());
app.use(session({
  name: "cs5200.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: false, // Local HTTP demonstration only.
    maxAge: 2 * 60 * 60 * 1000,
  },
}));

function requireLogin(req, res, next) {
  if (req.session.username === "admin") 
    return next();
  res.status(401).json({ error: "Please log in first." });
}

// Public connection check (development only).
app.get("/api/health", async (req, res) => {
  try {
    const [rows] = await db.query("SELECT DATABASE() AS databaseName");
    res.json({ connected: true, database: rows[0].databaseName });
  } catch (error) {
    console.error("Database connection failed:", error.message);
    res.status(503).json({ connected: false, error: "Database connection failed. Check XAMPP and .env." });
  }
});

app.get("/api/session", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ authenticated: req.session.username === "admin" });
});

app.post("/api/login", async (req, res) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  if (username !== "admin" || !password) {
    return res.status(401).json({ error: "Invalid username or password." });
  }
  try {
    const [rows] = await db.execute(
      "SELECT PasswordHash FROM APP_USER WHERE Username = ?",
      [username]
    );
    if (!rows.length || !(await bcrypt.compare(password, rows[0].PasswordHash))) {
      return res.status(401).json({ error: "Invalid username or password." });
    }
    req.session.regenerate((error) => {
      if (error) 
        return res.status(500).json({ error: "Could not start login session." });
      req.session.username = username;
      req.session.save((saveError) => {
        if (saveError) 
          return res.status(500).json({ error: "Could not save login session." });
        res.json({ authenticated: true });
      });
    });
  } catch (error) {
    console.error("Login failed:", error.message);
    res.status(500).json({ error: "Login unavailable. Verify APP_USER exists." });
  }
});

app.post("/api/logout", (req, res) => {
  req.session.destroy((error) => {
    if (error) 
      return res.status(500).json({ error: "Could not log out." });
    res.clearCookie("cs5200.sid");
    res.json({ loggedOut: true });
  });
});

// Protected SQL route: only authenticated users can retrieve student demand.
app.get("/api/active-requests", requireLogin, async (req, res) => {
  const termId = Number(req.query.termId);
  if (!Number.isSafeInteger(termId) || termId < 1) {
    return res.status(400).json({ error: "Choose a valid academic term." });
  }
  try {
    const [rows] = await db.execute(
      `SELECT TermID, Semester, Year, RequestedCourseCode,
              RequestedCourseName, ActiveRequests
       FROM ActiveCourseRequestsByTermView
       WHERE TermID = ?
       ORDER BY ActiveRequests DESC, RequestedCourseCode`,
      [termId]
    );
    res.json(rows);
  } catch (error) {
    console.error("Active request query failed:", error.message);
    res.status(500).json({ error: "Could not load active requests. Verify the view exists in the test database." });
  }
});

/*
 Request Status Management:
  - Updates a student's course request.
  - The existing database trigger automatically updates ActiveStatus.
 */

// Retrieves one request to verify its current status.
app.get("/api/request-status/:id", requireLogin, async (req, res) => {
  const requestId = Number(req.params.id);

  if (!Number.isSafeInteger(requestId) || requestId < 1) {
    return res.status(400).json({ error: "Invalid request ID." });
  }

  try {
    const [rows] = await db.execute(
      `SELECT RequestID, RequestStatus, ActiveStatus
       FROM COURSE_REQUEST
       WHERE RequestID = ?`,
      [requestId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "Request not found." });
    }

    res.json(rows[0]);
  } catch (error) {
    console.error("Request lookup failed:", error.message);
    res.status(500).json({ error: "Could not retrieve request." });
  }
});

// Updates a request and verifies that the triggers result is correct.
app.patch("/api/request-status/:id", requireLogin, async (req, res) => {
  const requestId = Number(req.params.id);
  const requestStatus = req.body?.requestStatus;

  const allowedStatuses = [
    "Pending",
    "Approved",
    "Waitlisted",
    "Denied",
    "Withdrawn"
  ];

  if (!Number.isSafeInteger(requestId) || requestId < 1) {
    return res.status(400).json({ error: "Invalid request ID." });
  }

  if (!allowedStatuses.includes(requestStatus)) {
    return res.status(400).json({ error: "Invalid request status." });
  }

  try {
    const [result] = await db.execute(
      `UPDATE COURSE_REQUEST
       SET RequestStatus = ?
       WHERE RequestID = ?`,
      [requestStatus, requestId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Request not found." });
    }

    const [rows] = await db.execute(
      `SELECT RequestID, RequestStatus, ActiveStatus
       FROM COURSE_REQUEST
       WHERE RequestID = ?`,
      [requestId]
    );

    res.json({
      message: "Request status updated successfully.",
      request: rows[0]
    });
  } catch (error) {
    console.error("Request update failed:", error.message);
    res.status(500).json({ error: "Could not update request." });
  }
});

// Retrieves overall recorded course requests.
// Includes all academic terms and request statuses.
app.get("/api/overall-requests", requireLogin, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT RequestedCourseCode,
              RequestedCourseName,
              TotalRequests
       FROM MostRequestedCoursesView
       ORDER BY TotalRequests DESC, RequestedCourseCode`
    );

    res.json(rows);

  } catch (error) {
    console.error("Overall request query failed:", error.message);

    res.status(500).json({
      error: "Could not load overall recorded requests. Verify the view exists."
    });
  }
});

// Retrieves course demand for a selected academic term.
// Executes the existing MariaDB stored procedure.
app.get("/api/term-demand", requireLogin, async (req, res) => {
  const termId = Number(req.query.termId);

  if (!Number.isSafeInteger(termId) || termId < 1) {
    return res.status(400).json({
      error: "Choose a valid academic term."
    });
  }

  try {
    const [resultSets] = await db.query(
      "CALL GetCourseDemandByTerm(?)",
      [termId]
    );

    res.json(resultSets[0]);

  } catch (error) {
    console.error("Term demand procedure failed:", error.message);

    res.status(500).json({
      error: "Could not retrieve term demand."
    });
  }
});


 // Creates a new academic program and associates it with an existing course.
 // Executes the AddProgramWithCourse stored procedure.
 app.post("/api/programs", requireLogin, async (req, res) => {
   const programName = String(req.body?.programName || "").trim();
   const courseCode = String(req.body?.courseCode || "").trim();
   const reqType = String(req.body?.reqType || "").trim();
   const breadthArea = req.body?.breadthArea == null ? null : String(req.body.breadthArea).trim() || null;

   const validTypes = ["Required", "Core", "Elective", "Optional"];

   if (!programName || programName.length > 50 || !courseCode || courseCode.length > 10 || !validTypes.includes(reqType) 
    || (breadthArea !== null && breadthArea.length > 20)) {
     return res.status(400).json({
       error: "Enter a valid program, course code, requirement type, and breadth area."
     });
   }

   try {
     await db.query(
       "CALL AddProgramWithCourse(?, ?, ?, ?)",
       [programName, courseCode, reqType, breadthArea]
     );

     res.status(201).json({
       message: "Program and course association created successfully.",
       programName,
       courseCode,
       requirementType: reqType,
       breadthArea
     });

   } catch (error) {
     console.error("Program creation failed:", error.message);

     if (error.code === "ER_DUP_ENTRY") {
       return res.status(409).json({
         error: "This program already exists."
       });
     }

     if (error.sqlState === "45000") {
       return res.status(400).json({
         error: error.sqlMessage
       });
     }

     res.status(500).json({
       error: "Could not create program."
     });
   }
 });

// Creates a new course and associates it with an existing program.
app.post("/api/courses", requireLogin, async (req, res) => {
  const {
    courseCode,
    courseName,
    description,
    credits,
    programId,
    reqType,
    breadthArea
  } = req.body || {};

  const validTypes = ["Required", "Core", "Elective", "Optional"];

  if (
    typeof courseCode !== "string" ||
    !courseCode.trim() ||
    courseCode.length > 10 ||
    typeof courseName !== "string" ||
    !courseName.trim() ||
    courseName.length > 30 ||
    typeof description !== "string" ||
    description.length > 150 ||
    !Number.isInteger(credits) ||
    credits < 1 ||
    !Number.isSafeInteger(programId) ||
    programId < 1 ||
    !validTypes.includes(reqType) ||
    (breadthArea != null &&
      (typeof breadthArea !== "string" || breadthArea.length > 20))
  ) {
    return res.status(400).json({
      error: "Enter valid course and program information."
    });
  }

  try {
    await db.query(
      "CALL AddCourseWithProgram(?, ?, ?, ?, ?, ?, ?)",
      [
        courseCode.trim(),
        courseName.trim(),
        description,
        credits,
        programId,
        reqType,
        breadthArea ?? null
      ]
    );

    res.status(201).json({
      message: "Course and program association created successfully.",
      courseCode,
      programId,
      requirementType: reqType
    });

  } catch (error) {
    console.error("Course creation failed:", error.message);

    res.status(400).json({
      error: "Could not create course. Check the course code and program ID."
    });
  }
});

// Development-only browser refresh, matching the original starter
app.get("/__dev/reload", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  res.write("data: connected\n\n");
});

// Dashboard page
app.get(["/", "/index.html"], (req, res) => {
  if (req.session.username !== "admin") 
    return res.redirect("/login");
  res.sendFile(path.join(frontendDir, "index.html"));
});

// Login page
app.get("/login", (req, res) => {
  if (req.session.username === "admin") 
    return res.redirect("/"); // Redirects to dashboard, not login page, if already logged in.
  res.sendFile(path.join(frontendDir, "login.html"));
});

// Serves static frontend files (CSS, JS, images, etc.) without exposing the index.html file.
app.use(express.static(frontendDir, { index: false }));

// Starts the server where the app is listening for requests on port 3000.
app.listen(PORT, () => {
  console.log(`App: http://localhost:${PORT}`);
  console.log(`Database target: ${process.env.DB_NAME || "(not configured)"}`);
});