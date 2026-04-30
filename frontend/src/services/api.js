import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';
const AUTH_TOKEN_KEY = 'auth_token';
const authListeners = new Set();

const readToken = () => localStorage.getItem(AUTH_TOKEN_KEY);

const notifyAuthChange = (token) => {
  authListeners.forEach((listener) => listener(token));
};

export const getAuthToken = () => readToken();

export const setAuthToken = (token) => {
  if (token) {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(AUTH_TOKEN_KEY);
  }
  notifyAuthChange(token || null);
};

export const clearAuthToken = () => {
  setAuthToken(null);
};

export const subscribeToAuth = (listener) => {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
};

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
});

api.interceptors.request.use((config) => {
  const token = readToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      clearAuthToken();
    }
    return Promise.reject(error);
  }
);

export const authApi = {
  login: async (password) => {
    const response = await axios.post(`${API_BASE}/login`, { password });
    const token = response.data?.token;
    if (token) {
      setAuthToken(token);
    }
    return response;
  },
  logout: clearAuthToken,
  getToken: getAuthToken,
  subscribe: subscribeToAuth,
};

export const taskApi = {
  getAll: () => api.get('/tasks'),
  getById: (id) => api.get(`/tasks/${id}`),
  create: (data) => api.post('/tasks', data),
  update: (id, data) => api.put(`/tasks/${id}`, data),
  delete: (id) => api.delete(`/tasks/${id}`),
  start: (id) => api.post(`/tasks/${id}/start`),
  pause: (id) => api.post(`/tasks/${id}/pause`),
  stop: (id) => api.post(`/tasks/${id}/stop`),
  getLogs: (id, limit = 100) => api.get(`/tasks/${id}/logs`, { params: { limit } }),
};

export const orderApi = {
  getAll: (taskId, limit = 100) => api.get('/orders', { params: { task_id: taskId || undefined, limit } }),
  getById: (id) => api.get(`/orders/${id}`),
  close: (id) => api.post(`/orders/${id}/close`),
  cancel: (id) => api.post(`/orders/${id}/cancel`),
  getReconcileStatus: () => api.get('/orders/reconcile/status'),
  getPositionsOverview: () => api.get('/orders/positions/overview'),
  getPnlSummary: () => api.get('/orders/pnl/summary'),
};

export const apiKeyApi = {
  getAll: () => api.get('/apikeys'),
  getById: (id) => api.get(`/apikeys/${id}`),
  create: (data) => api.post('/apikeys', data),
  update: (id, data) => api.put(`/apikeys/${id}`, data),
  delete: (id) => api.delete(`/apikeys/${id}`),
  activate: (id) => api.post(`/apikeys/${id}/activate`),
  test: (data) => api.post('/apikeys/test', data),
};

export const indicatorApi = {
  getSymbols: (exchange = 'okx') => api.get('/indicators/symbols', { params: { exchange } }),
  getKlines: (params) => api.get('/indicators/klines', { params }),
  getIndicators: (params) => api.get('/indicators/indicators', { params }),
  getSupportedIndicators: () => api.get('/indicators/supported-indicators'),
  getSupportedIntervals: () => api.get('/indicators/supported-intervals'),
  healthCheck: () => api.get('/indicators/health'),
};

export const riskApi = {
  getStatus: () => api.get('/risk/status'),
  emergencyStop: () => api.post('/risk/emergency-stop'),
  emergencyResume: (data = {}) => api.post('/risk/emergency-resume', data),
  updateConfig: (data) => api.put('/risk/config', data),
};

export const systemApi = {
  ready: () => api.get('/system/ready'),
};

export const backtestApi = {
  run: (data) => api.post('/backtest/run', data),
};

export const notificationApi = {
  getConfig: () => api.get('/notification/telegram/config'),
  saveConfig: (data) => api.post('/notification/telegram/config', data),
  test: (data) => api.post('/notification/telegram/test', data),
};

export default api;
