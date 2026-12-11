const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api/v1";

// Reusable API request function
export async function apiRequest(endpoint, options = {}) {
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(data.message || `API request failed: ${response.status}`);
    error.status = response.status;
    error.code = data.code;
    error.errors = data.errors;
    throw error;
  }

  return data;
}

// Database health check
export async function getDatabaseHealth() {
  return apiRequest("/database-health");
}
