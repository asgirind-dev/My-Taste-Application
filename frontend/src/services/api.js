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
    const error = new Error(
      data.message || `API request failed: ${response.status}`
    );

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

// User login
export async function loginUser(username, password) {
  return apiRequest("/auth/login", {
    method: "POST",
    body: JSON.stringify({
      username,
      password,
    }),
  });
}

// Backward compatibility
export async function login(credentials) {
  return loginUser(credentials.username, credentials.password);
}

// Get authenticated user session
export async function getMe(token) {
  return apiRequest("/auth/me", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

// Get authenticated user permissions
export async function getPermissions(token) {
  return apiRequest("/auth/me/permissions", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}