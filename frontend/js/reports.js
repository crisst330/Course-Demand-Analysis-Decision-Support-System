const termSelect = document.getElementById("reportTerm");
const termButton = document.getElementById("loadTermDemand");
const termResults = document.getElementById("termResults");
const termStatus = document.getElementById("termStatus");
const typesButton = document.getElementById("loadRequirementTypes");
const typesResults = document.getElementById("typesResults");
const typesStatus = document.getElementById("typesStatus");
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

// Fills the term dropdown from the TERM table, with Spring 2027 (TermID 4) selected.
fetchJson("/api/terms")
  .then((terms) => {
    for (const term of terms) {
      const selected = term.TermID === 4;
      termSelect.add(new Option(`${term.Semester} ${term.Year}`, term.TermID, selected, selected));
    }
  })
  .catch((error) => {
    termStatus.textContent = error.message;
  });

// Demand counts come from Timothy's /api/term-demand (GetCourseDemandByTerm).
// Course name, campus, and mode come from /api/term-offerings, matched by CRN.
termButton.addEventListener("click", async () => {
  termButton.disabled = true;
  termResults.replaceChildren();
  termStatus.textContent = "Loading live database results...";

  const termId = encodeURIComponent(termSelect.value);
  try {
    const [demand, offerings] = await Promise.all([
      fetchJson(`/api/term-demand?termId=${termId}`),
      fetchJson(`/api/term-offerings?termId=${termId}`),
    ]);

    let total = 0;
    for (const offering of offerings) {
      const match = demand.find((item) => item.CourseOffering === offering.CRN);
      const requests = match ? Number(match.TotalRequests) : 0;
      total += requests;
      const row = document.createElement("tr");
      const values = [
        offering.CRN,
        offering.CourseCode,
        offering.CourseName,
        offering.CampusName,
        offering.CourseMode,
        requests,
      ];
      for (const value of values) {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        row.appendChild(cell);
      }
      termResults.appendChild(row);
    }

    const termLabel = termSelect.selectedOptions[0].textContent;
    termStatus.textContent =
      `${offerings.length} offering(s); ${total} recorded request(s) for ${termLabel}.`;
  } catch (error) {
    termStatus.textContent = error.message;
  } finally {
    termButton.disabled = false;
  }
});

typesButton.addEventListener("click", async () => {
  typesButton.disabled = true;
  typesResults.replaceChildren();
  typesStatus.textContent = "Loading live database results...";

  try {
    const counts = await fetchJson("/api/reports/requirement-types");
    const values = [
      counts.RequiredCourses,
      counts.CoreCourses,
      counts.ElectiveCourses,
      counts.OptionalCourses,
    ];
    const row = document.createElement("tr");
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = String(value);
      row.appendChild(cell);
    }
    typesResults.appendChild(row);

    const total = values.reduce((sum, value) => sum + Number(value), 0);
    typesStatus.textContent = `${total} program-course assignment(s) counted.`;
  } catch (error) {
    typesStatus.textContent = error.message;
  } finally {
    typesButton.disabled = false;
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
    termStatus.textContent = error.message;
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