import { useEffect, useState } from 'react';
import { Routes, Route, Link, NavLink, useLocation } from 'react-router-dom';
import TaskList from './pages/TaskList';
import TaskForm from './pages/TaskForm';
import TaskDetail from './pages/TaskDetail';
import ApiKeyConfig from './pages/ApiKeyConfig';
import NotificationConfig from './pages/NotificationConfig';
import { authApi } from './services/api';

function LoginGate() {
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      await authApi.login(password);
      setPassword('');
    } catch (requestError) {
      setError(requestError.response?.data?.error || '登录失败，请检查密码');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-header">
          <span className="eyebrow">受保护控制台</span>
          <h1>量化交易系统</h1>
          <p>后端已启用 JWT 认证。输入登录密码后才能访问任务、订单和风控接口。</p>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-label" htmlFor="login-password">登录密码</label>
            <input
              id="login-password"
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="请输入后端 LOGIN_PASSWORD"
              required
            />
          </div>
          {error && <div className="inline-feedback inline-feedback-error">{error}</div>}
          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting ? '登录中...' : '登录'}
          </button>
        </form>
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="card empty">
      <h2>页面不存在</h2>
      <p className="mt-2">该地址没有对应页面，请返回任务列表或重新选择导航。</p>
      <Link to="/" className="mt-4 inline-block">
        <button className="btn btn-primary">返回任务列表</button>
      </Link>
    </div>
  );
}

function AppShell() {
  const location = useLocation();

  return (
    <div className="container">
      <nav className="header app-header">
        <div>
          <span className="eyebrow">Investor Audit Frontend</span>
          <h1>量化交易系统</h1>
        </div>
        <div className="app-nav">
          <NavLink to="/" className={({ isActive }) => `nav-link ${isActive && location.pathname === '/' ? 'nav-link-active' : ''}`}>任务列表</NavLink>
          <NavLink to="/tasks/new" className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}>创建任务</NavLink>
          <NavLink to="/settings" className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}>API 配置</NavLink>
          <NavLink to="/notifications" className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}>通知配置</NavLink>
          <button type="button" className="btn btn-outline" onClick={() => authApi.logout()}>退出登录</button>
        </div>
      </nav>

      <Routes>
        <Route path="/" element={<TaskList />} />
        <Route path="/tasks/new" element={<TaskForm />} />
        <Route path="/tasks/:id" element={<TaskDetail />} />
        <Route path="/tasks/:id/edit" element={<TaskForm />} />
        <Route path="/settings" element={<ApiKeyConfig />} />
        <Route path="/notifications" element={<NotificationConfig />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </div>
  );
}

function App() {
  const [token, setToken] = useState(authApi.getToken());

  useEffect(() => authApi.subscribe(setToken), []);

  if (!token) {
    return <LoginGate />;
  }

  return <AppShell />;
}

export default App;
