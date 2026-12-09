const loadButton = document.getElementById("loadLinks");
const results = document.getElementById("results");
const statusMessage = document.getElementById("status");
const selectedLabel = document.getElementById("selectedLabel");
const programIdInput = document.getElementById("programId");
const courseCodeInput = document.getElementById("courseCode");
const typeSelect = document.getElementById("requirementType");
const breadthInput = document.getElementById("breadthArea");
const updateButton = document.getElementById("updateLink");
const deleteButton = document.getElementById("deleteLink");
const actionResults = document.getElementById("actionResults");
const actionMessage = document.getElementById("actionMessage");
const logoutButton = document.getElementById("logoutButton");

// The link chosen in the table, or null when nothing is selected.
let selected = null;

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

// Adds one table row. Values are written as text, never as HTML.
function appendRow(tbody, values) {
  const row = document.createElement("tr");
  for (const value of values) {
    const cell = document.createElement("td");
    cell.textContent = String(value ?? "");
    row.appendChild(cell);
  }
  tbody.appendChild(row);
  return row;
}

// Builds the API address for one link. The course code is encoded for the URL.
function linkUrl(link) {
  return `/api/program-courses/${encodeURIComponent(link.ProgramID)}/${encodeURIComponent(link.CourseCode)}`;
}

function setSelected(link) {
  selected = link;
  const hasLink = link !== null;
  programIdInput.disabled = !hasLink;
  courseCodeInput.disabled = !hasLink;
  typeSelect.disabled = !hasLink;
  breadthInput.disabled = !hasLink;
  updateButton.disabled = !hasLink;
  deleteButton.disabled = !hasLink;
  if (hasLink) {
    selectedLabel.textContent =
      `Selected: ${link.ProgramName} (program ${link.ProgramID}) and ${link.CourseCode}.`;
    programIdInput.value = link.ProgramID;
    courseCodeInput.value = link.CourseCode;
    typeSelect.value = link.CourseRequirementType;
    breadthInput.value = link.BreadthArea ?? "";
  } else {
    selectedLabel.textContent = "No course selected.";
    programIdInput.value = "";
    courseCodeInput.value = "";
    breadthInput.value = "";
  }
}

// Loads every link. Keeps the current selection if that link still exists.
async function loadLinks() {
  loadButton.disabled = true;
  results.replaceChildren();
  statusMessage.textContent = "Loading live database results...";

  try {
    const links = await fetchJson("/api/program-courses");
    let stillSelected = null;
    for (const link of links) {
      const row = appendRow(results, [
        link.ProgramID,
        link.ProgramName,
        link.CourseCode,
        link.CourseName,
        link.CourseRequirementType,
        link.BreadthArea,
      ]);
      const isSelected =
        selected &&
        selected.ProgramID === link.ProgramID &&
        selected.CourseCode === link.CourseCode;
      if (isSelected) {
        row.classList.add("table-active");
        stillSelected = link;
      }
      row.style.cursor = "pointer";
      row.addEventListener("click", () => {
        for (const other of results.rows) other.classList.remove("table-active");
        row.classList.add("table-active");
        setSelected(link);
      });
    }
    if (!stillSelected) 
      setSelected(null);
    statusMessage.textContent = `${links.length} course assignment(s) found.`;
  } catch (error) {
    statusMessage.textContent = error.message;
  } finally {
    loadButton.disabled = false;
  }
}

loadButton.addEventListener("click", loadLinks);
loadLinks();

// Updates the selected link and shows it Before and After. The key fields are
// sent too, so trg_programcourse_before_update can refuse a changed program ID
// or course code, and its message is shown here.
updateButton.addEventListener("click", async () => {
  if (!selected) 
    return;
  updateButton.disabled = true;
  deleteButton.disabled = true;
  actionResults.replaceChildren();
  actionMessage.textContent = "Loading live database results...";

  try {
    const { before, after } = await fetchJson(linkUrl(selected), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        programId: programIdInput.value,
        courseCode: courseCodeInput.value,
        courseRequirementType: typeSelect.value,
        breadthArea: breadthInput.value,
      }),
    });
    for (const [step, link] of [["Before", before], ["After", after]]) {
      appendRow(actionResults, [
        step,
        `${link.ProgramName} (${link.ProgramID})`,
        link.CourseCode,
        link.CourseRequirementType,
        link.BreadthArea,
      ]);
    }
    actionMessage.textContent =
      `Updated ${after.CourseCode} in ${after.ProgramName}: requirement type is now ${after.CourseRequirementType}.`;
    selected = after;
    await loadLinks();
  } catch (error) {
    actionMessage.textContent = `Not updated: ${error.message}`;
  } finally {
    const hasLink = selected !== null;
    updateButton.disabled = !hasLink;
    deleteButton.disabled = !hasLink;
  }
});

// Deletes the selected link after confirmation. The database trigger
// trg_programcourse_before_delete can refuse it, and its message is shown here.
deleteButton.addEventListener("click", async () => {
  if (!selected) 
    return;
  const link = selected;
  const confirmed = window.confirm(
    `Delete the link between ${link.ProgramName} and ${link.CourseCode}? This cannot be undone.`
  );
  if (!confirmed) 
    return;

  updateButton.disabled = true;
  deleteButton.disabled = true;
  actionResults.replaceChildren();
  actionMessage.textContent = "Loading live database results...";

  try {
    const { deleted } = await fetchJson(linkUrl(link), { method: "DELETE" });
    appendRow(actionResults, [
      "Deleted",
      `${deleted.ProgramName} (${deleted.ProgramID})`,
      deleted.CourseCode,
      deleted.CourseRequirementType,
      deleted.BreadthArea,
    ]);
    actionMessage.textContent =
      `Deleted the link between ${deleted.ProgramName} and ${deleted.CourseCode}.`;
    setSelected(null);
    await loadLinks();
  } catch (error) {
    actionMessage.textContent = `Not deleted: ${error.message}`;
    updateButton.disabled = false;
    deleteButton.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  logoutButton.disabled = true;
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (!response.ok) 
      throw new Error("Could not log out.");
    window.location.assign("/login");
  } catch (error) {
    statusMessage.textContent = error.message;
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