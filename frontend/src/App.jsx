import { Routes, Route, Link } from 'react-router-dom';
import TaskList from './pages/TaskList';
import TaskForm from './pages/TaskForm';
import TaskDetail from './pages/TaskDetail';
import ApiKeyConfig from './pages/ApiKeyConfig';
import NotificationConfig from './pages/NotificationConfig';

function App() {
  return (
    <div className="container">
      <nav className="header">
        <h1>量化交易系统</h1>
        <div className="flex gap-2">
          <Link to="/"><button className="btn btn-outline">任务列表</button></Link>
          <Link to="/settings"><button className="btn btn-outline">API 配置</button></Link>
          <Link to="/notifications"><button className="btn btn-outline">通知配置</button></Link>
        </div>
      </nav>
      <Routes>
        <Route path="/" element={<TaskList />} />
        <Route path="/tasks/new" element={<TaskForm />} />
        <Route path="/tasks/:id" element={<TaskDetail />} />
        <Route path="/tasks/:id/edit" element={<TaskForm />} />
        <Route path="/settings" element={<ApiKeyConfig />} />
        <Route path="/notifications" element={<NotificationConfig />} />
      </Routes>
    </div>
  );
}

export default App;