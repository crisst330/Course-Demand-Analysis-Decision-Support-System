const logoutButton = document.getElementById("logoutButton");

// Fetches JSON from the API. Sends the user to /login if the session ended.
async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("Please log in first.");
  }
  const data = await response.json();
  if (!response.ok) 
    throw new Error(data.error || "Request failed.");
  return data;
}

function postJson(url, body) {
  return fetchJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Reads one input or select and trims it.
function value(id) {
  return document.getElementById(id).value.trim();
}

// Empties text inputs after a successful save. Selects keep their choice.
function clearInputs(ids) {
  for (const id of ids) 
    document.getElementById(id).value = "";
}

// Connects a button to a save action. The action returns the success message;
// a thrown error (including a database rule message) is shown as "Not saved".
function wireForm(buttonId, messageId, save) {
  const button = document.getElementById(buttonId);
  const message = document.getElementById(messageId);
  button.addEventListener("click", async () => {
    button.disabled = true;
    message.textContent = "Saving to the database...";
    try {
      message.textContent = await save();
    } catch (error) {
      message.textContent = `Not saved: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  });
}

// New program + existing course -> POST /api/programs (AddProgramWithCourse).
wireForm("addProgramButton", "addProgramMessage", async () => {
  const data = await postJson("/api/programs", {
    programName: value("aProgramName"),
    courseCode: value("aCourseCode"),
    reqType: value("aReqType"),
    breadthArea: value("aBreadthArea"),
  });
  clearInputs(["aProgramName", "aCourseCode", "aBreadthArea"]);
  return `Created program ${data.programName} and linked it to ${data.courseCode} as ${data.requirementType}.`;
});

// New course + existing program -> POST /api/courses (AddCourseWithProgram).
wireForm("addCourseButton", "addCourseMessage", async () => {
  const data = await postJson("/api/courses", {
    courseCode: value("bCourseCode"),
    courseName: value("bCourseName"),
    description: value("bDescription"),
    credits: Number(value("bCredits")),
    programId: Number(value("bProgramId")),
    reqType: value("bReqType"),
    breadthArea: value("bBreadthArea"),
  });
  clearInputs([
    "bCourseCode",
    "bCourseName",
    "bDescription",
    "bCredits",
    "bProgramId",
    "bBreadthArea",
  ]);
  return `Created course ${data.courseCode} and linked it to program ${data.programId} as ${data.requirementType}.`;
});

// New program + new course -> POST /api/programs/with-new-course (AddProgramAndCourse).
wireForm("addBothButton", "addBothMessage", async () => {
  const link = await postJson("/api/programs/with-new-course", {
    programName: value("cProgramName"),
    courseCode: value("cCourseCode"),
    courseName: value("cCourseName"),
    courseDescription: value("cDescription"),
    credits: Number(value("cCredits")),
    courseRequirementType: value("cReqType"),
    breadthArea: value("cBreadthArea"),
  });
  clearInputs([
    "cProgramName",
    "cCourseCode",
    "cCourseName",
    "cDescription",
    "cCredits",
    "cBreadthArea",
  ]);
  return `Created program ${link.ProgramName} (ID ${link.ProgramID}) and course ${link.CourseCode}, linked as ${link.CourseRequirementType}.`;
});

logoutButton.addEventListener("click", async () => {
  logoutButton.disabled = true;
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (!response.ok) 
      throw new Error("Could not log out.");
    window.location.assign("/login");
  } catch (error) {
    document.getElementById("addProgramMessage").textContent = error.message;
    logoutButton.disabled = false;
  }
});

// Keeps the existing development-only browser auto-refresh.
const liveReload = new EventSource("/__dev/reload");
let connectedOnce = false;
liveReload.onopen = () => {
  if (connectedOnce) 
    window.location.reload();
  connectedOnce = true;
};