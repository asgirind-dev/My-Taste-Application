const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api/v1";

// Resolve /api root for auth endpoints that work both on /api/auth and /api/v1/auth
const AUTH_BASE_URL = API_BASE_URL.replace(/\/api\/v1\/?$/, "/api/v1");

export async function loginUser(username, password) {
  const response = await fetch(`${AUTH_BASE_URL}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });

  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data.message || `Login failed (${response.status})`);
    error.statusCode = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

export async function getMe(token) {
  const response = await fetch(`${AUTH_BASE_URL}/auth/me`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data.message || `Session validation failed (${response.status})`);
    error.statusCode = response.status;
    throw error;
  }

  return data;
}

export async function getDatabaseHealth() {
  const response = await fetch(`${API_BASE_URL}/database-health`);

  if (!response.ok) {
    throw new Error(`API request failed: ${response.status}`);
  }

  return response.json();
}
