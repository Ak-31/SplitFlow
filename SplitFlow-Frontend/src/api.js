/**
 * api.js — SplitFlow API Client
 * ─────────────────────────────────────────────────────────────────
 * Wraps Axios with:
 *   • Automatic Authorization header injection from localStorage
 *   • Transparent access-token refresh on 401
 *   • Centralised error normalisation
 */
import axios from "axios";

const BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

// ── Axios instance ───────────────────────────────────────────────
const api = axios.create({
  baseURL: BASE_URL,
  headers: { "Content-Type": "application/json" },
  timeout: 15_000,
});

// ── Request interceptor — attach JWT ─────────────────────────────
api.interceptors.request.use(config => {
  const token = localStorage.getItem("access_token");
  if (token) config.headers["Authorization"] = `Bearer ${token}`;
  return config;
});

// ── Response interceptor — auto-refresh ──────────────────────────
let _refreshing = false;
let _queue      = [];

const processQueue = (error, token = null) => {
  _queue.forEach(({ resolve, reject }) => {
    error ? reject(error) : resolve(token);
  });
  _queue = [];
};

api.interceptors.response.use(
  res => res,
  async err => {
    const orig = err.config;
    if (err.response?.status !== 401 || orig._retry) return Promise.reject(err);

    if (_refreshing) {
      return new Promise((resolve, reject) => {
        _queue.push({ resolve, reject });
      }).then(token => {
        orig.headers["Authorization"] = `Bearer ${token}`;
        return api(orig);
      });
    }

    orig._retry = true;
    _refreshing = true;

    const refresh = localStorage.getItem("refresh_token");
    if (!refresh) {
      _refreshing = false;
      window.location.href = "/";    // force re-login
      return Promise.reject(err);
    }

    try {
      const { data } = await axios.post(`${BASE_URL}/auth/token/refresh/`, { refresh });
      const newAccess = data.access;
      localStorage.setItem("access_token",  newAccess);
      if (data.refresh) localStorage.setItem("refresh_token", data.refresh);
      api.defaults.headers.common["Authorization"] = `Bearer ${newAccess}`;
      processQueue(null, newAccess);
      orig.headers["Authorization"] = `Bearer ${newAccess}`;
      return api(orig);
    } catch (refreshErr) {
      processQueue(refreshErr, null);
      localStorage.removeItem("access_token");
      localStorage.removeItem("refresh_token");
      window.location.href = "/";
      return Promise.reject(refreshErr);
    } finally {
      _refreshing = false;
    }
  },
);

// ── Token helpers ────────────────────────────────────────────────
export const authAPI = {
  login: (username, password) =>
    api.post("/auth/token/", { username, password }).then(r => {
      localStorage.setItem("access_token",  r.data.access);
      localStorage.setItem("refresh_token", r.data.refresh);
      return r.data;
    }),

  register: payload => api.post("/auth/register/", payload).then(r => r.data),

  logout: () => {
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh_token");
  },
};

// ── User endpoints ───────────────────────────────────────────────
export const userAPI = {
  me:     ()       => api.get("/users/me/").then(r => r.data),
  update: payload  => api.patch("/users/me/", payload).then(r => r.data),
  search: query    => api.get(`/users/?search=${encodeURIComponent(query)}`).then(r => r.data),
};

// ── Group endpoints ──────────────────────────────────────────────
export const groupAPI = {
  list:         ()            => api.get("/groups/").then(r => r.data.results ?? r.data),
  get:          id            => api.get(`/groups/${id}/`).then(r => r.data),
  create:       payload       => api.post("/groups/", payload).then(r => r.data),
  update:       (id, payload) => api.patch(`/groups/${id}/`, payload).then(r => r.data),
  delete:       id            => api.delete(`/groups/${id}/`),
  addMember:    (id, userId)  => api.post(`/groups/${id}/add_member/`,    { user_id: userId }).then(r => r.data),
  removeMember: (id, userId)  => api.post(`/groups/${id}/remove_member/`, { user_id: userId }).then(r => r.data),

  /**
   * Fetch settlement plan for a group.
   * Returns { optimized, direct, net_balances, stats }
   */
  settle: id => api.get(`/groups/${id}/settle/`).then(r => r.data),
};

// ── Expense endpoints ────────────────────────────────────────────
export const expenseAPI = {
  list:   groupId  => api.get(`/expenses/?group_id=${groupId}`).then(r => r.data.results ?? r.data),
  get:    id       => api.get(`/expenses/${id}/`).then(r => r.data),
  create: payload  => api.post("/expenses/", payload).then(r => r.data),
  update: (id, p)  => api.patch(`/expenses/${id}/`, p).then(r => r.data),
  delete: id       => api.delete(`/expenses/${id}/`),
};

// ── Settlement endpoints ─────────────────────────────────────────
export const settlementAPI = {
  list:    groupId => api.get(`/settlements/?group_id=${groupId}`).then(r => r.data.results ?? r.data),
  create:  payload => api.post("/settlements/", payload).then(r => r.data),
  confirm: id      => api.patch(`/settlements/${id}/confirm/`).then(r => r.data),
};

// ── Dashboard ────────────────────────────────────────────────────
export const dashboardAPI = {
  get: () => api.get("/dashboard/").then(r => r.data),
};

export default api;
