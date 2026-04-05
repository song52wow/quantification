import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
});

// 任务相关
export const taskApi = {
  getAll: () => api.get('/tasks'),
  getById: (id) => api.get(`/tasks/${id}`),
  create: (data) => api.post('/tasks', data),
  update: (id, data) => api.put(`/tasks/${id}`, data),
  delete: (id) => api.delete(`/tasks/${id}`),
  start: (id) => api.post(`/tasks/${id}/start`),
  pause: (id) => api.post(`/tasks/${id}/pause`),
  stop: (id) => api.post(`/tasks/${id}/stop`),
  getLogs: (id, limit = 100) => api.get(`/tasks/${id}/logs?limit=${limit}`),
};

// 订单相关
export const orderApi = {
  getAll: (taskId) => api.get(`/orders?task_id=${taskId || ''}`),
  getById: (id) => api.get(`/orders/${id}`),
};

// API Key 相关
export const apiKeyApi = {
  getAll: () => api.get('/apikeys'),
  getById: (id) => api.get(`/apikeys/${id}`),
  create: (data) => api.post('/apikeys', data),
  update: (id, data) => api.put(`/apikeys/${id}`, data),
  delete: (id) => api.delete(`/apikeys/${id}`),
  activate: (id) => api.post(`/apikeys/${id}/activate`),
  test: (data) => api.post('/apikeys/test', data),
};

// 指标服务相关
export const indicatorApi = {
  getSymbols: (exchange = 'okx') => api.get(`/indicators/symbols?exchange=${exchange}`),
  getKlines: (params) => api.get('/indicators/klines', { params }),
  getIndicators: (params) => api.get('/indicators/indicators', { params }),
  getSupportedIndicators: () => api.get('/indicators/supported-indicators'),
  getSupportedIntervals: () => api.get('/indicators/supported-intervals'),
  healthCheck: () => api.get('/indicators/health'),
};

export default api;