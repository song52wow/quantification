import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { taskApi } from '../services/api';

function TaskList() {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchTasks = async () => {
    try {
      const res = await taskApi.getAll();
      setTasks(res.data.data || []);
    } catch (error) {
      console.error('Failed to fetch tasks:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTasks();
  }, []);

  const handleStart = async (id) => {
    try {
      await taskApi.start(id);
      fetchTasks();
    } catch (error) {
      alert(error.response?.data?.error || '启动失败');
    }
  };

  const handlePause = async (id) => {
    try {
      await taskApi.pause(id);
      fetchTasks();
    } catch (error) {
      alert(error.response?.data?.error || '暂停失败');
    }
  };

  const handleStop = async (id) => {
    try {
      await taskApi.stop(id);
      fetchTasks();
    } catch (error) {
      alert(error.response?.data?.error || '停止失败');
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('确定要删除这个任务吗？')) return;
    try {
      await taskApi.delete(id);
      fetchTasks();
    } catch (error) {
      alert(error.response?.data?.error || '删除失败');
    }
  };

  const getStatusBadge = (status) => {
    const map = {
      draft: '草稿',
      running: '运行中',
      paused: '已暂停',
      stopped: '已停止',
      error: '异常',
    };
    return <span className={`badge badge-${status}`}>{map[status] || status}</span>;
  };

  if (loading) return <div className="loading">加载中...</div>;

  return (
    <div>
      <div className="header">
        <h2>任务列表</h2>
        <Link to="/tasks/new">
          <button className="btn btn-primary">+ 创建任务</button>
        </Link>
      </div>

      {tasks.length === 0 ? (
        <div className="empty">
          <p>暂无任务</p>
          <Link to="/tasks/new">
            <button className="btn btn-primary mt-4">创建第一个任务</button>
          </Link>
        </div>
      ) : (
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>任务名称</th>
                <th>交易对</th>
                <th>周期</th>
                <th>方向</th>
                <th>状态</th>
                <th>最近执行</th>
                <th>最近信号</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map(task => (
                <tr key={task.id}>
                  <td>
                    <Link to={`/tasks/${task.id}`}>{task.name}</Link>
                  </td>
                  <td>{task.symbol}</td>
                  <td>{task.interval}</td>
                  <td>{task.side === 'buy' ? '买入' : '卖出'}</td>
                  <td>{getStatusBadge(task.status)}</td>
                  <td>{task.last_run_at ? new Date(task.last_run_at).toLocaleString() : '-'}</td>
                  <td style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {task.last_signal || '-'}
                  </td>
                  <td>
                    <div className="flex gap-2">
                      {task.status === 'draft' && (
                        <button className="btn btn-success btn-sm" onClick={() => handleStart(task.id)}>启动</button>
                      )}
                      {task.status === 'running' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => handlePause(task.id)}>暂停</button>
                      )}
                      {task.status === 'paused' && (
                        <button className="btn btn-primary btn-sm" onClick={() => handleStart(task.id)}>恢复</button>
                      )}
                      {task.status !== 'draft' && task.status !== 'stopped' && (
                        <button className="btn btn-outline btn-sm" onClick={() => handleStop(task.id)}>停止</button>
                      )}
                      <Link to={`/tasks/${task.id}`}>
                        <button className="btn btn-outline btn-sm">详情</button>
                      </Link>
                      <Link to={`/tasks/${task.id}/edit`}>
                        <button className="btn btn-outline btn-sm">编辑</button>
                      </Link>
                      <button className="btn btn-danger btn-sm" onClick={() => handleDelete(task.id)}>删除</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default TaskList;