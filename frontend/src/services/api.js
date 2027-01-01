const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api/v1";

// Resolve /api root for auth endpoints that work both on /api/auth and /api/v1/auth
const AUTH_BASE_URL = API_BASE_URL.replace(/\/api\/v1\/?$/, "/api/v1");

export async function adminRequest(path, method = "GET", body) {
  const root = import.meta.env.ADMIN_PROXY ? "/api" : API_BASE_URL.replace(/(?:\/v1)?\/?$/, "");
  const request = {
    method,
    headers: {
      Authorization: `Bearer ${localStorage.getItem("token")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  };
  let response;
  let data;
  try {
    response = await fetch(`${root}/admin/${path}`, request);
    data = await response.json();
  } catch {
    const reason = response
      ? `The admin API returned an unexpected response (HTTP ${response.status}).`
      : "Could not reach the admin API. Check that the backend is running.";
    const guidance = method === "POST" && path === "users"
      ? " Refresh the user list before retrying to avoid creating a duplicate."
      : "";
    throw new Error(reason + guidance);
  }
  if (!response.ok) throw new Error(data.message || "Administration request failed.");
  return data;
}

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
