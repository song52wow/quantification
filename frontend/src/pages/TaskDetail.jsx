import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { taskApi, orderApi } from '../services/api';

function TaskDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [task, setTask] = useState(null);
  const [orders, setOrders] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchData = async () => {
    try {
      const [taskRes, ordersRes, logsRes] = await Promise.all([
        taskApi.getById(id),
        orderApi.getAll(id),
        taskApi.getLogs(id, 50),
      ]);
      setTask(taskRes.data.data);
      setOrders(ordersRes.data.data || []);
      setLogs(logsRes.data.data || []);
    } catch (error) {
      console.error('Failed to fetch task:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 10000);
    return () => clearInterval(interval);
  }, [id]);

  const handleStart = async () => {
    try {
      await taskApi.start(id);
      fetchData();
    } catch (error) {
      alert(error.response?.data?.error || '启动失败');
    }
  };

  const handlePause = async () => {
    try {
      await taskApi.pause(id);
      fetchData();
    } catch (error) {
      alert(error.response?.data?.error || '暂停失败');
    }
  };

  const handleStop = async () => {
    try {
      await taskApi.stop(id);
      fetchData();
    } catch (error) {
      alert(error.response?.data?.error || '停止失败');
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

  const getOrderStatusBadge = (status) => {
    const map = {
      pending: '待成交',
      filled: '已成交',
      cancelled: '已撤销',
      partially_filled: '部分成交',
    };
    return <span className={`badge badge-${status === 'filled' ? 'success' : status === 'pending' ? 'running' : 'stopped'}`}>
      {map[status] || status}
    </span>;
  };

  const getLogLevelClass = (level) => {
    const map = {
      info: '',
      success: 'log-success',
      error: 'log-error',
      warning: 'log-warning',
    };
    return map[level] || '';
  };

  if (loading) return <div className="loading">加载中...</div>;
  if (!task) return <div className="empty">任务不存在</div>;

  return (
    <div>
      <div className="header">
        <div className="flex flex-center gap-4">
          <Link to="/"><button className="btn btn-outline">返回</button></Link>
          <h2>{task.name}</h2>
          {getStatusBadge(task.status)}
        </div>
        <div className="flex gap-2">
          {task.status === 'draft' && (
            <button className="btn btn-success" onClick={handleStart}>启动任务</button>
          )}
          {task.status === 'running' && (
            <button className="btn btn-secondary" onClick={handlePause}>暂停</button>
          )}
          {task.status === 'paused' && (
            <button className="btn btn-primary" onClick={handleStart}>恢复</button>
          )}
          {task.status !== 'draft' && task.status !== 'stopped' && (
            <button className="btn btn-outline" onClick={handleStop}>停止</button>
          )}
          <Link to={`/tasks/${id}/edit`}>
            <button className="btn btn-outline">编辑</button>
          </Link>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3 className="mb-4">任务信息</h3>
          <div className="info-grid">
            <div className="info-item">
              <span className="info-label">交易对</span>
              <span className="info-value">{task.symbol}</span>
            </div>
            <div className="info-item">
              <span className="info-label">周期</span>
              <span className="info-value">{task.interval}</span>
            </div>
            <div className="info-item">
              <span className="info-label">方向</span>
              <span className="info-value">{task.side === 'buy' ? '买入' : '卖出'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">订单类型</span>
              <span className="info-value">{task.order_type === 'limit' ? '限价单' : '市价单'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">下单数量</span>
              <span className="info-value">{task.quantity || '-'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">下单金额</span>
              <span className="info-value">{task.amount ? `${task.amount} USDT` : '-'}</span>
            </div>
          </div>
        </div>

        <div className="card">
          <h3 className="mb-4">止盈止损</h3>
          <div className="info-grid">
            <div className="info-item">
              <span className="info-label">模式</span>
              <span className="info-value">
                {task.tp_sl_mode === 'mode_b' ? '模式B：0.3%止损 + 3倍ATR动态止盈' : '模式A：0.2%止损 + 2倍ATR动态止盈'}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">止盈</span>
              <span className="info-value">
                {task.take_profit_enabled
                  ? `${task.take_profit_value}${task.take_profit_type === 'percentage' ? '%' : ' USDT'}`
                  : '未启用'}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">止损</span>
              <span className="info-value">
                {task.stop_loss_enabled
                  ? `${task.stop_loss_value}${task.stop_loss_type === 'percentage' ? '%' : ' USDT'}`
                  : '未启用'}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">最近执行</span>
              <span className="info-value">{task.last_run_at ? new Date(task.last_run_at).toLocaleString() : '-'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">最近信号</span>
              <span className="info-value">{task.last_signal || '-'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">连续失败</span>
              <span className="info-value">{task.consecutive_failures || 0} 次</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card mt-4">
        <h3 className="mb-4">策略配置</h3>
        {task.strategy_config ? (
          <pre className="code-block">{JSON.stringify(typeof task.strategy_config === 'string' ? JSON.parse(task.strategy_config) : task.strategy_config, null, 2)}</pre>
        ) : (
          <p className="text-gray">未配置策略</p>
        )}
      </div>

      <div className="card mt-4">
        <h3 className="mb-4">订单记录</h3>
        {orders.length === 0 ? (
          <div className="empty">暂无订单</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>时间</th>
                <th>方向</th>
                <th>价格</th>
                <th>数量</th>
                <th>止损</th>
                <th>模式</th>
                <th>动态止盈</th>
                <th>平仓原因</th>
                <th>状态</th>
                <th>交易所订单号</th>
              </tr>
            </thead>
            <tbody>
              {orders.map(order => (
                <tr key={order.id}>
                  <td>{new Date(order.created_at).toLocaleString()}</td>
                  <td>{order.side === 'buy' ? '买入' : '卖出'}</td>
                  <td>{order.price || '市价'}</td>
                  <td>{order.quantity}</td>
                  <td>{order.initial_stop_loss ? order.initial_stop_loss.toFixed(2) : '-'}</td>
                  <td>{order.tp_sl_mode === 'mode_b' ? '模式B' : '模式A'}</td>
                  <td>{order.trailing_stop_price ? order.trailing_stop_price.toFixed(2) : '-'}</td>
                  <td>{order.close_reason === 'stop_loss' ? '止损' : order.close_reason === 'trailing_profit' ? '动态止盈' : '-'}</td>
                  <td>{getOrderStatusBadge(order.status)}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{order.exchange_order_id || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card mt-4">
        <h3 className="mb-4">任务日志</h3>
        <div className="log-list">
          {logs.length === 0 ? (
            <div className="empty">暂无日志</div>
          ) : (
            logs.map(log => (
              <div key={log.id} className={`log-item ${getLogLevelClass(log.level)}`}>
                <span className="log-time">{new Date(log.created_at).toLocaleTimeString()}</span>
                <span className={`log-level log-level-${log.level}`}>{log.level}</span>
                <span className="log-type">[{log.event_type}]</span>
                <span className="log-content">{log.content}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <style>{`
        .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .info-item { display: flex; flex-direction: column; }
        .info-label { font-size: 12px; color: #6b7280; margin-bottom: 4px; }
        .info-value { font-size: 14px; font-weight: 500; }
        .code-block { background: #f3f4f6; padding: 12px; border-radius: 6px; overflow: auto; font-size: 13px; }
        .log-list { max-height: 300px; overflow-y: auto; }
        .log-item { padding: 8px 12px; border-bottom: 1px solid #f3f4f6; font-size: 13px; display: flex; gap: 8px; align-items: center; }
        .log-item:hover { background: #f9fafb; }
        .log-time { color: #9ca3af; font-family: monospace; }
        .log-level { padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 500; }
        .log-level-info { background: #dbeafe; color: #2563eb; }
        .log-level-success { background: #dcfce7; color: #16a34a; }
        .log-level-error { background: #fee2e2; color: #dc2626; }
        .log-type { color: #6b7280; }
        .log-content { flex: 1; }
      `}</style>
    </div>
  );
}

export default TaskDetail;