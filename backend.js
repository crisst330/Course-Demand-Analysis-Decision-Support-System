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

// Sends database errors in the team's { error } shape. Trigger and procedure
// rejections (SIGNAL SQLSTATE '45000') carry messages written for users.
function sendDatabaseError(res, error, label, fallbackMessage) {
  if (error.sqlState === "45000")
    return res.status(400).json({ error: error.sqlMessage });
  if (error.errno === 1062)
    return res.status(409).json({ error: "That record already exists." });
  if (error.errno === 1451)
    return res.status(409).json({ error: "This record is still used by other data." });
  if (error.errno === 1452)
    return res.status(400).json({ error: "A referenced record does not exist." });
  if (error.errno === 1265 || error.errno === 1406)
    return res.status(400).json({ error: "One of the values is not valid for its column." });
  console.error(`${label} failed:`, error.message);
  res.status(500).json({ error: fallbackMessage });
}

// Parses a positive integer ID from a query string, route parameter, or body.
function toPositiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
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
    sendDatabaseError(res, error, "Course creation", "Could not create course. Check the course code and program ID.");
  }
});

// Which page uses which API route (every logged-in page also calls POST /api/logout):
//   Login page:          POST /api/login
//   Dashboard:           GET /api/active-requests, GET /api/overall-requests
//   Student Requests:    GET /api/terms, GET /api/requests,
//                        GET and PATCH /api/request-status/:id
//   Reports:             GET /api/terms, GET /api/term-demand, GET /api/term-offerings,
//                        GET /api/reports/requirement-types
//   Programs (planned, Mingjun's programs.html):
//                        POST /api/programs, POST /api/courses, POST /api/programs/with-new-course
//   Database Management (planned, Mingjun's integrity.html):
//                        GET /api/program-courses, PATCH /api/program-courses/:programId/:courseCode
//   No page:             GET /api/health (connection check), GET /api/session

// Retrieves all academic terms for the term dropdowns.
// Used by: Student Requests (term filter) and Reports (term dropdown).
app.get("/api/terms", requireLogin, async (req, res) => {
  try {
    const [rows] = await db.execute(
      "SELECT TermID, Semester, Year FROM TERM ORDER BY TermID"
    );
    res.json(rows);
  } catch (error) {
    sendDatabaseError(res, error, "Term query", "Could not load academic terms.");
  }
});

// Retrieves student course requests from CourseRequestView.
// Search, active status, and term filters are optional.
// Used by: Student Requests (request list and filters).
app.get("/api/requests", requireLogin, async (req, res) => {
  const search = String(req.query.search || "").trim();
  const activeStatus = req.query.activeStatus;
  const termId = toPositiveId(req.query.termId);
  const validStatuses = ["Active", "In-process", "Not Active"];

  if (search.length > 100)
    return res.status(400).json({ error: "Search text is too long." });
  if (activeStatus && !validStatuses.includes(activeStatus))
    return res.status(400).json({ error: "Choose a valid active status." });
  if (req.query.termId && !termId)
    return res.status(400).json({ error: "Choose a valid academic term." });

  const conditions = [];
  const params = [];
  if (search) {
    conditions.push(
      "(V.StudentName LIKE CONCAT('%', ?, '%') OR V.CourseCode LIKE CONCAT('%', ?, '%') OR V.CourseName LIKE CONCAT('%', ?, '%'))"
    );
    params.push(search, search, search);
  }
  if (activeStatus) {
    conditions.push("V.ActiveStatus = ?");
    params.push(activeStatus);
  }
  if (termId) {
    conditions.push("T.TermID = ?");
    params.push(termId);
  }

  try {
    const [rows] = await db.execute(
      `SELECT V.RequestID, V.StudentName, V.CourseCode, V.CourseName,
              V.CampusName, T.TermID, T.Semester, T.Year,
              CR.RequestStatus, V.ActiveStatus
       FROM CourseRequestView AS V
       JOIN COURSE_REQUEST AS CR ON V.RequestID = CR.RequestID
       JOIN COURSE_OFFERING AS CO ON CR.CRN = CO.CRN
       JOIN TERM AS T ON CO.TermID = T.TermID
       ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
       ORDER BY V.RequestID`,
      params
    );
    res.json(rows);
  } catch (error) {
    sendDatabaseError(res, error, "Course request query", "Could not load course requests.");
  }
});

// Retrieves course offering details (course name, campus, mode) for a term.
// Used by: Reports (course demand by academic term), joined to /api/term-demand by CRN.
app.get("/api/term-offerings", requireLogin, async (req, res) => {
  const termId = toPositiveId(req.query.termId);
  if (!termId)
    return res.status(400).json({ error: "Choose a valid academic term." });

  try {
    const [rows] = await db.execute(
      `SELECT CO.CRN, CO.CourseCode, C.CourseName, CA.CampusName, CO.CourseMode
       FROM COURSE_OFFERING AS CO
       JOIN COURSE AS C ON CO.CourseCode = C.CourseCode
       JOIN CAMPUS AS CA ON CO.CampusID = CA.CampusID
       WHERE CO.TermID = ?
       ORDER BY CO.CRN`,
      [termId]
    );
    res.json(rows);
  } catch (error) {
    sendDatabaseError(res, error, "Term offering query", "Could not load course offerings.");
  }
});

// Counts program-course links by requirement type.
// Executes the CountProgramCourseTypes stored procedure (ProgramCourseCursor).
// Used by: Reports (course requirement types).
app.get("/api/reports/requirement-types", requireLogin, async (req, res) => {
  try {
    const [resultSets] = await db.query("CALL CountProgramCourseTypes()");
    res.json(resultSets[0][0]);
  } catch (error) {
    sendDatabaseError(res, error, "Requirement type procedure", "Could not count requirement types.");
  }
});

// Program-course links with program and course names.
// Shared by the three program-course routes below.
const programCourseSelect =
  `SELECT PC.ProgramID, P.ProgramName, PC.CourseCode, C.CourseName,
          PC.CourseRequirementType, PC.BreadthArea
   FROM PROGRAM_COURSE AS PC
   JOIN PROGRAM AS P ON PC.ProgramID = P.ProgramID
   JOIN COURSE AS C ON PC.CourseCode = C.CourseCode`;

// Retrieves all program-course links.
// Used by: Database Management (planned, Mingjun's integrity.html).
app.get("/api/program-courses", requireLogin, async (req, res) => {
  try {
    const [rows] = await db.execute(
      `${programCourseSelect}
       ORDER BY PC.ProgramID, PC.CourseCode`
    );
    res.json(rows);
  } catch (error) {
    sendDatabaseError(res, error, "Program-course query", "Could not load program-course links.");
  }
});

// Updates a program-course link. trg_programcourse_before_update rejects any
// change to ProgramID or CourseCode, and its message is sent to the browser.
// Used by: Database Management (planned, Mingjun's integrity.html).
app.patch("/api/program-courses/:programId/:courseCode", requireLogin, async (req, res) => {
  const programId = toPositiveId(req.params.programId);
  const courseCode = req.params.courseCode;
  const body = req.body || {};
  const validTypes = ["Required", "Core", "Elective", "Optional"];

  if (!programId || courseCode.length > 10)
    return res.status(400).json({ error: "Choose a valid program-course link." });
  if (body.programId !== undefined && !toPositiveId(body.programId))
    return res.status(400).json({ error: "Enter a valid program ID." });
  if (body.courseCode !== undefined &&
    (typeof body.courseCode !== "string" || !body.courseCode.trim() || body.courseCode.trim().length > 10))
    return res.status(400).json({ error: "Enter a valid course code." });
  if (body.courseRequirementType !== undefined && !validTypes.includes(body.courseRequirementType))
    return res.status(400).json({ error: "Choose a valid requirement type." });
  if (body.breadthArea != null && (typeof body.breadthArea !== "string" || body.breadthArea.trim().length > 20))
    return res.status(400).json({ error: "Breadth area must be 20 characters or fewer." });

  try {
    const linkQuery = `${programCourseSelect} WHERE PC.ProgramID = ? AND PC.CourseCode = ?`;
    const [beforeRows] = await db.execute(linkQuery, [programId, courseCode]);
    if (!beforeRows.length)
      return res.status(404).json({ error: "Program-course link not found." });
    const before = beforeRows[0];

    // Key changes are sent as well, so the trigger can reject them.
    await db.execute(
      `UPDATE PROGRAM_COURSE
       SET ProgramID = ?, CourseCode = ?, CourseRequirementType = ?, BreadthArea = ?
       WHERE ProgramID = ? AND CourseCode = ?`,
      [
        toPositiveId(body.programId) ?? before.ProgramID,
        body.courseCode?.trim() ?? before.CourseCode,
        body.courseRequirementType ?? before.CourseRequirementType,
        body.breadthArea === undefined ? before.BreadthArea : body.breadthArea?.trim() || null,
        programId,
        courseCode
      ]
    );

    const [afterRows] = await db.execute(linkQuery, [programId, courseCode]);
    res.json({ before, after: afterRows[0] });
  } catch (error) {
    sendDatabaseError(res, error, "Program-course update", "Could not update the program-course link.");
  }
});

// Deletes a program-course link. trg_programcourse_before_delete can reject
// it, and its message is sent to the browser.
app.delete("/api/program-courses/:programId/:courseCode", requireLogin, async (req, res) => {
  const programId = toPositiveId(req.params.programId);
  const courseCode = req.params.courseCode;
  if (!programId || courseCode.length > 10)
    return res.status(400).json({ error: "Choose a valid program-course link." });

  try {
    const [rows] = await db.execute(
      `${programCourseSelect} WHERE PC.ProgramID = ? AND PC.CourseCode = ?`,
      [programId, courseCode]
    );
    if (!rows.length)
      return res.status(404).json({ error: "Program-course link not found." });

    await db.execute(
      "DELETE FROM PROGRAM_COURSE WHERE ProgramID = ? AND CourseCode = ?",
      [programId, courseCode]
    );
    res.json({ deleted: rows[0] });
  } catch (error) {
    sendDatabaseError(res, error, "Program-course delete", "Could not delete the program-course link.");
  }
});

// Creates a new program and a new course, and links them.
// Executes the AddProgramAndCourse stored procedure.
// Used by: Programs (planned, Mingjun's programs.html, the "add both" form).
app.post("/api/programs/with-new-course", requireLogin, async (req, res) => {
  const programName = String(req.body?.programName || "").trim();
  const courseCode = String(req.body?.courseCode || "").trim();
  const courseName = String(req.body?.courseName || "").trim();
  const courseDescription = String(req.body?.courseDescription || "").trim() || null;
  const credits = Number(req.body?.credits);
  const reqType = req.body?.courseRequirementType;
  const breadthArea = String(req.body?.breadthArea || "").trim() || null;
  const validTypes = ["Required", "Core", "Elective", "Optional"];

  if (!programName || programName.length > 50 || !courseCode || courseCode.length > 10 ||
    !courseName || courseName.length > 30 ||
    (courseDescription !== null && courseDescription.length > 150) ||
    !Number.isSafeInteger(credits) || credits < 1 || !validTypes.includes(reqType) ||
    (breadthArea !== null && breadthArea.length > 20)) {
    return res.status(400).json({
      error: "Enter a valid program name, course, credits, requirement type, and breadth area."
    });
  }

  try {
    await db.query(
      "CALL AddProgramAndCourse(?, ?, ?, ?, ?, ?, ?)",
      [programName, courseCode, courseName, courseDescription, credits, reqType, breadthArea]
    );
    const [rows] = await db.execute(
      `${programCourseSelect} WHERE P.ProgramName = ?`,
      [programName]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    sendDatabaseError(res, error, "Program and course creation", "Could not create the program and course.");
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

// Student Requests page
app.get(["/requests", "/requests.html"], (req, res) => {
  if (req.session.username !== "admin")
    return res.redirect("/login");
  res.sendFile(path.join(frontendDir, "requests.html"));
});

// Reports page
app.get(["/reports", "/reports.html"], (req, res) => {
  if (req.session.username !== "admin")
    return res.redirect("/login");
  res.sendFile(path.join(frontendDir, "reports.html"));
});

// Database Management page
app.get(["/integrity", "/integrity.html"], (req, res) => {
  if (req.session.username !== "admin")
    return res.redirect("/login");
  res.sendFile(path.join(frontendDir, "integrity.html"));
});

// Programs page
app.get(["/programs", "/programs.html"], (req, res) => {
  if (req.session.username !== "admin")
    return res.redirect("/login");
  res.sendFile(path.join(frontendDir, "programs.html"));
});

// Serves static frontend files (CSS, JS, images, etc.) without exposing the index.html file.
app.use(express.static(frontendDir, { index: false }));

// Starts the server where the app is listening for requests on port 3000.
app.listen(PORT, () => {
  console.log(`App: http://localhost:${PORT}`);
  console.log(`Database target: ${process.env.DB_NAME || "(not configured)"}`);
});