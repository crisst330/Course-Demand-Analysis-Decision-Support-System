const button = document.getElementById("loadRequests");
const termSelect = document.getElementById("term");
const results = document.getElementById("results");
const statusMessage = document.getElementById("status");
const logoutButton = document.getElementById("logoutButton");

button.addEventListener("click", async () => {
  button.disabled = true;
  results.replaceChildren();
  statusMessage.textContent = "Loading live database results...";

  try {
    const response = await fetch(
      `/api/active-requests?termId=${encodeURIComponent(termSelect.value)}`
    );
    if (response.status === 401) {
      window.location.assign("/login");
      return;
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Request failed.");

    for (const item of data) {
      const row = document.createElement("tr");
      const values = [
        `${item.Semester} ${item.Year}`,
        item.RequestedCourseCode,
        item.RequestedCourseName,
        item.ActiveRequests,
      ];
      for (const value of values) {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        row.appendChild(cell);
      }
      results.appendChild(row);
    }

    // One course row may represent many 'Active' requests.
    const totalActiveRequests = data.reduce(
      (sum, item) => sum + Number(item.ActiveRequests), 0
    );
    statusMessage.textContent =
      `${data.length} course(s); ${totalActiveRequests} 'Active' request(s) for the selected term.`;
  } catch (error) {
    statusMessage.textContent = error.message;
  } finally {
    button.disabled = false;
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
  if (connectedOnce) window.location.reload();
  connectedOnce = true;
};
// Separate report: counts recorded requests across ALL terms and statuses.
const overallButton = document.getElementById("loadOverall");
const overallResults = document.getElementById("overallResults");
const overallStatus = document.getElementById("overallStatus");

overallButton.addEventListener("click", async () => {
  overallButton.disabled = true;
  overallResults.replaceChildren();
  overallStatus.textContent = "Loading overall recorded requests...";

  try {
    const response = await fetch("/api/overall-requests");
    if (response.status === 401) {
      window.location.assign("/login");
      return;
    }
    const data = await response.json();
    if (!response.ok) 
      throw new Error(data.error || "Request failed.");

    for (const item of data) {
      const row = document.createElement("tr");
      for (const value of [item.RequestedCourseCode, item.RequestedCourseName, item.TotalRequests]) {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        row.appendChild(cell);
      }
      overallResults.appendChild(row);
    }

    const total = data.reduce((sum, item) => sum + Number(item.TotalRequests), 0);
    overallStatus.textContent = `${data.length} course(s); ${total} recorded request(s) across all terms and statuses.`;
  } catch (error) {
    overallStatus.textContent = error.message;
  } finally {
    overallButton.disabled = false;
  }
});