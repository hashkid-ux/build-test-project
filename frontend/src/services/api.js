const BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001/api';

function buildUrl(endpoint, params) {
  const url = new URL(endpoint, BASE_URL);
  if (params && typeof params === 'object') {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    });
  }
  return url.toString();
}

function handleResponse(res) {
  if (!res.ok) {
    return res.json().catch(() => ({}));
  }
  return res.json();
}

export async function get(endpoint, params) {
  const res = await fetch(buildUrl(endpoint, params), {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
  });
  return handleResponse(res);
}

export async function post(endpoint, data) {
  const res = await fetch(buildUrl(endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    credentials: 'include',
  });
  return handleResponse(res);
}