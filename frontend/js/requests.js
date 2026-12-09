const searchInput = document.getElementById("search");
const activeStatusSelect = document.getElementById("activeStatus");
const termSelect = document.getElementById("termFilter");
const loadButton = document.getElementById("loadRequests");
const results = document.getElementById("results");
const statusMessage = document.getElementById("status");
const requestIdInput = document.getElementById("requestId");
const newStatusSelect = document.getElementById("newStatus");
const updateButton = document.getElementById("updateStatus");
const updateResults = document.getElementById("updateResults");
const updateMessage = document.getElementById("updateMessage");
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

// Adds one table row. Values are written as text, never as HTML.
function appendRow(tbody, values) {
  const row = document.createElement("tr");
  for (const value of values) {
    const cell = document.createElement("td");
    cell.textContent = String(value);
    row.appendChild(cell);
  }
  tbody.appendChild(row);
}

async function loadRequests() {
  loadButton.disabled = true;
  results.replaceChildren();
  statusMessage.textContent = "Loading live database results...";

  try {
    const query = new URLSearchParams({
      search: searchInput.value,
      activeStatus: activeStatusSelect.value,
      termId: termSelect.value,
    });
    const data = await fetchJson(`/api/requests?${query}`);
    for (const item of data) {
      appendRow(results, [
        item.RequestID,
        item.StudentName,
        item.CourseCode,
        item.CourseName,
        item.CampusName,
        `${item.Semester} ${item.Year}`,
        item.RequestStatus,
        item.ActiveStatus,
      ]);
    }
    statusMessage.textContent = `${data.length} request(s) found.`;
  } catch (error) {
    statusMessage.textContent = error.message;
  } finally {
    loadButton.disabled = false;
  }
}

loadButton.addEventListener("click", loadRequests);

// Clicking a request row fills its ID into the update form.
results.addEventListener("click", (event) => {
  const row = event.target.closest("tr");
  if (row) 
    requestIdInput.value = row.cells[0].textContent;
});

// Fills the term filter from the TERM table, then loads the full list once.
fetchJson("/api/terms")
  .then((terms) => {
    for (const term of terms) {
      termSelect.add(new Option(`${term.Semester} ${term.Year}`, term.TermID));
    }
  })
  .catch((error) => {
    statusMessage.textContent = error.message;
  });
loadRequests();

// Uses Timothy's request-status routes: GET for Before, PATCH for After.
updateButton.addEventListener("click", async () => {
  updateButton.disabled = true;
  updateResults.replaceChildren();
  updateMessage.textContent = "Loading live database results...";

  // An empty ID is sent as 0 so the server returns "Invalid request ID."
  const url = `/api/request-status/${encodeURIComponent(requestIdInput.value || 0)}`;
  try {
    const before = await fetchJson(url);
    const { request: after } = await fetchJson(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestStatus: newStatusSelect.value }),
    });
    appendRow(updateResults, ["Before", before.RequestID, before.RequestStatus, before.ActiveStatus]);
    appendRow(updateResults, ["After", after.RequestID, after.RequestStatus, after.ActiveStatus]);
    updateMessage.textContent =
      `Request ${after.RequestID}: request status set to ${after.RequestStatus}; ` +
      `active status is now ${after.ActiveStatus}.`;
    loadRequests();
  } catch (error) {
    updateMessage.textContent = error.message;
  } finally {
    updateButton.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  logoutButton.disabled = true;
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (!response.ok) throw new Error("Could not log out.");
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