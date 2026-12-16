chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "GET_CURRENT_ENTITY") {
    const params = new URLSearchParams(window.location.search);
    sendResponse({
      orgUrl: window.location.origin,
      entityName: params.get("etn") || ""
    });
  }

  if (request.action === "FETCH_METADATA") {
    fetch(`${window.location.origin}/api/data/v9.2/${request.endpoint}`, {
      method: "GET",
      credentials: "include",
      headers: {
        "Accept": "application/json",
        "OData-MaxVersion": "4.0",
        "OData-Version": "4.0"
      }
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        return res.json();
      })
      .then((data) => sendResponse({ success: true, data }))
      .catch((err) => sendResponse({ success: false, error: err.message }));

    return true; // Keep message channel open for async fetch
  }
});