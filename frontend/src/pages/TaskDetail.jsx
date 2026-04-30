import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { orderApi, taskApi } from '../services/api';

const TASK_STATUS_LABELS = {
  draft: '草稿',
  running: '运行中',
  paused: '已暂停',
  paused_risk: '风控暂停',
  stopped: '已停止',
  error: '异常',
};

const ORDER_STATUS_LABELS = {
  pending: '待成交',
  partially_filled: '部分成交',
  filled: '已成交',
  closing: '平仓中',
  closed: '已平仓',
  canceled: '已取消',
  cancelled: '已撤销',
  expired: '已过期',
  rejected: '已拒绝',
};

const formatDateTime = (value) => (value ? new Date(value).toLocaleString() : '-');
const formatShortTime = (value) => (value ? new Date(value).toLocaleTimeString() : '-');
const formatNumber = (value, digits = 2) => (
  Number.isFinite(Number(value)) ? Number(value).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '-'
);

const parseJson = (value) => {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

function describeCondition(condition) {
  const params = Object.entries(condition.params || {})
    .map(([key, value]) => `${key}=${value}`)
    .join('，');

  const base = `${condition.indicator} ${condition.operator || ''} ${condition.value ?? '-'}`.trim();
  return params ? `${base}（${params}）` : base;
}

function StrategySummary({ strategyConfig }) {
  if (!strategyConfig?.conditions?.length) {
    return <p className="text-muted">未配置策略</p>;
  }

  return (
    <div className="stack-sm">
      <div className="pill-row">
        <span className="badge badge-running">逻辑 {strategyConfig.logic || 'AND'}</span>
        <span className="form-help">当前只支持扁平条件组合，后端尚不支持嵌套逻辑。</span>
      </div>
      {strategyConfig.conditions.map((condition, index) => (
        <div key={`${condition.indicator}-${index}`} className="detail-list-row">
          <strong>条件 {index + 1}</strong>
          <span>{describeCondition(condition)}</span>
        </div>
      ))}
    </div>
  );
}

function TaskDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [task, setTask] = useState(null);
  const [orders, setOrders] = useState([]);
  const [logs, setLogs] = useState([]);
  const [logLimit, setLogLimit] = useState(50);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [actionLoading, setActionLoading] = useState({});
  const [confirmState, setConfirmState] = useState(null);

  const strategyConfig = useMemo(() => parseJson(task?.strategy_config), [task]);
  const riskConfig = useMemo(() => parseJson(task?.risk_config), [task]);

  const showFeedback = (type, message) => setFeedback({ type, message });

  const withActionLoading = async (key, runner) => {
    setActionLoading((current) => ({ ...current, [key]: true }));
    try {
      await runner();
    } finally {
      setActionLoading((current) => ({ ...current, [key]: false }));
    }
  };

  const fetchData = async ({ silent = false, nextLogLimit = logLimit } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const [taskRes, ordersRes, logsRes] = await Promise.all([
        taskApi.getById(id),
        orderApi.getAll(id, 200),
        taskApi.getLogs(id, nextLogLimit),
      ]);
      setTask(taskRes.data.data || null);
      setOrders(ordersRes.data.data || []);
      setLogs(logsRes.data.data || []);
      setLogLimit(nextLogLimit);
    } catch (error) {
      const message = error.response?.data?.error || '加载任务详情失败';
      showFeedback('error', message);
      if (error.response?.status === 404) {
        navigate('/');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
    const intervalId = setInterval(() => fetchData({ silent: true }), 10000);
    return () => clearInterval(intervalId);
  }, [id]);

  const requestAction = (type, payload = {}) => {
    setConfirmState({ type, ...payload });
  };

  const handleConfirmedAction = async () => {
    if (!confirmState) return;
    const current = confirmState;
    setConfirmState(null);

    if (current.type === 'start') {
      await withActionLoading('task-start', async () => {
        await taskApi.start(id);
        showFeedback('success', '任务已启动');
        await fetchData({ silent: true });
      });
      return;
    }

    if (current.type === 'pause') {
      await withActionLoading('task-pause', async () => {
        await taskApi.pause(id);
        showFeedback('success', '任务已暂停');
        await fetchData({ silent: true });
      });
      return;
    }

    if (current.type === 'stop') {
      await withActionLoading('task-stop', async () => {
        await taskApi.stop(id);
        showFeedback('success', '任务已停止');
        await fetchData({ silent: true });
      });
      return;
    }

    if (current.type === 'close-order') {
      await withActionLoading(`close-${current.order.id}`, async () => {
        const response = await orderApi.close(current.order.id);
        const pnl = response.data?.data?.realized_pnl;
        showFeedback('success', `已发起手动平仓，已实现盈亏 ${formatNumber(pnl)} USDT`);
        await fetchData({ silent: true });
      });
      return;
    }

    if (current.type === 'cancel-order') {
      await withActionLoading(`cancel-${current.order.id}`, async () => {
        await orderApi.cancel(current.order.id);
        showFeedback('success', '已撤销挂单');
        await fetchData({ silent: true });
      });
    }
  };

  const handleActionError = (error) => {
    showFeedback('error', error.response?.data?.error || '操作失败');
  };

  const getTaskStatusBadge = (status) => (
    <span className={`badge badge-${status}`}>{TASK_STATUS_LABELS[status] || status}</span>
  );

  const getOrderStatusBadge = (status) => (
    <span className={`badge badge-${status}`}>{ORDER_STATUS_LABELS[status] || status}</span>
  );

  const getCloseReason = (reason) => {
    if (!reason) return '-';
    const map = {
      stop_loss: '止损',
      trailing_profit: '动态止盈',
      manual: '手动平仓',
      take_profit: '止盈',
      end_of_backtest: '回测结束',
    };
    return map[reason] || reason;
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

  const taskActionButtons = () => {
    const canResume = task.status === 'paused' || task.status === 'paused_risk';

    return (
      <div className="action-group">
        {task.status === 'draft' && (
          <button className="btn btn-success" onClick={() => requestAction('start')} disabled={actionLoading['task-start']}>
            {actionLoading['task-start'] ? '启动中...' : '启动任务'}
          </button>
        )}
        {task.status === 'running' && (
          <button className="btn btn-secondary" onClick={() => requestAction('pause')} disabled={actionLoading['task-pause']}>
            {actionLoading['task-pause'] ? '暂停中...' : '暂停'}
          </button>
        )}
        {canResume && (
          <button className="btn btn-primary" onClick={() => requestAction('start')} disabled={actionLoading['task-start']}>
            {actionLoading['task-start'] ? '恢复中...' : '恢复'}
          </button>
        )}
        {!['draft', 'stopped'].includes(task.status) && (
          <button className="btn btn-outline" onClick={() => requestAction('stop')} disabled={actionLoading['task-stop']}>
            {actionLoading['task-stop'] ? '停止中...' : '停止'}
          </button>
        )}
        <button className="btn btn-outline" onClick={() => fetchData({ silent: true })} disabled={refreshing}>
          {refreshing ? '刷新中...' : '刷新'}
        </button>
        <Link to={`/tasks/${id}/edit`}>
          <button className="btn btn-outline">编辑</button>
        </Link>
      </div>
    );
  };

  if (loading) return <div className="loading">加载中...</div>;
  if (!task) return <div className="empty card">任务不存在</div>;

  return (
    <div className="page-stack">
      <div className="header">
        <div className="page-title-row">
          <Link to="/">
            <button className="btn btn-outline">返回列表</button>
          </Link>
          <div>
            <h2>{task.name}</h2>
            <div className="pill-row">
              {getTaskStatusBadge(task.status)}
              <span className="form-help">{task.symbol} · {task.interval} · {task.side === 'buy' ? '买入' : '卖出'}</span>
            </div>
          </div>
        </div>
        {taskActionButtons()}
      </div>

      {feedback && (
        <div className={`inline-feedback inline-feedback-${feedback.type}`}>
          <span>{feedback.message}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFeedback(null)}>关闭</button>
        </div>
      )}

      <div className="grid-2 responsive-grid">
        <div className="card">
          <h3 className="mb-4">任务信息</h3>
          <div className="info-grid">
            <div className="info-item">
              <span className="info-label">订单类型</span>
              <span className="info-value">{task.order_type === 'limit' ? '限价单' : '市价单'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">价格策略</span>
              <span className="info-value">
                {task.order_type === 'market'
                  ? '市价成交'
                  : task.price_type === 'percentage'
                    ? `相对现价 ${task.price_value || 0}%`
                    : `固定价格 ${task.price_value || '-'}`}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">下单数量</span>
              <span className="info-value">{task.quantity || '-'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">下单金额</span>
              <span className="info-value">{task.amount ? `${task.amount} USDT` : '-'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">最近执行</span>
              <span className="info-value">{formatDateTime(task.last_run_at)}</span>
            </div>
            <div className="info-item">
              <span className="info-label">最近信号</span>
              <span className="info-value cell-wrap">{task.last_signal || '-'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">连续失败</span>
              <span className="info-value">{task.consecutive_failures || 0} 次</span>
            </div>
            <div className="info-item">
              <span className="info-label">最近更新时间</span>
              <span className="info-value">{formatDateTime(task.updated_at)}</span>
            </div>
          </div>
        </div>

        <div className="card">
          <h3 className="mb-4">风险与保护</h3>
          <div className="info-grid">
            <div className="info-item">
              <span className="info-label">TP/SL 模式</span>
              <span className="info-value">{task.tp_sl_mode === 'mode_b' ? '模式 B：0.3% 止损 + 3 ATR' : '模式 A：0.2% 止损 + 2 ATR'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">止盈</span>
              <span className="info-value">
                {task.take_profit_enabled ? `${task.take_profit_value}${task.take_profit_type === 'percentage' ? '%' : ''}` : '未启用'}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">止损</span>
              <span className="info-value">
                {task.stop_loss_enabled ? `${task.stop_loss_value}${task.stop_loss_type === 'percentage' ? '%' : ''}` : '未启用'}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">任务仓位上限</span>
              <span className="info-value">
                {riskConfig?.max_task_position_usdt ? `${formatNumber(riskConfig.max_task_position_usdt)} USDT` : '未配置'}
              </span>
            </div>
            <div className="info-item">
              <span className="info-label">任务数量上限</span>
              <span className="info-value">{riskConfig?.max_task_position_qty || '未配置'}</span>
            </div>
            <div className="info-item">
              <span className="info-label">状态说明</span>
              <span className="info-value">{task.status === 'paused_risk' ? '被风控机制暂停，需要人工核查后再恢复' : '正常'}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <h3 className="mb-4">策略配置</h3>
        <StrategySummary strategyConfig={strategyConfig} />
      </div>

      <div className="card table-card">
        <div className="section-header">
          <h3>订单记录</h3>
          <span className="form-help">已适配成交同步、手动平仓、已实现 PnL 和关闭原因字段。</span>
        </div>
        {orders.length === 0 ? (
          <div className="empty compact-empty">暂无订单</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>时间</th>
                <th>状态</th>
                <th>交易所状态</th>
                <th>成交</th>
                <th>均价</th>
                <th>平仓</th>
                <th>PnL</th>
                <th>关闭原因</th>
                <th>同步时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>
                    <div>{formatDateTime(order.created_at)}</div>
                    <div className="form-help">{order.side === 'buy' ? '买入' : '卖出'} · {order.order_type === 'limit' ? '限价' : '市价'}</div>
                  </td>
                  <td>{getOrderStatusBadge(order.status)}</td>
                  <td>{order.exchange_state || '-'}</td>
                  <td>
                    <div>数量 {formatNumber(order.filled_qty || order.quantity, 6)}</div>
                    <div className="form-help">委托 {formatNumber(order.quantity, 6)}</div>
                  </td>
                  <td>
                    <div>成交均价 {formatNumber(order.avg_fill_price || order.price)}</div>
                    <div className="form-help">委托价 {order.price ? formatNumber(order.price) : '市价'}</div>
                  </td>
                  <td>
                    <div>平仓价 {order.close_price ? formatNumber(order.close_price) : '-'}</div>
                    <div className="form-help">{formatDateTime(order.closed_at)}</div>
                  </td>
                  <td className={Number(order.realized_pnl) >= 0 ? 'text-success' : 'text-danger'}>
                    {order.realized_pnl == null ? '-' : `${formatNumber(order.realized_pnl)} USDT`}
                  </td>
                  <td>{getCloseReason(order.close_reason)}</td>
                  <td>{formatDateTime(order.last_synced_at)}</td>
                  <td>
                    {['pending', 'partially_filled'].includes(order.status) ? (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={() => requestAction('cancel-order', { order })}
                        disabled={actionLoading[`cancel-${order.id}`]}
                      >
                        {actionLoading[`cancel-${order.id}`] ? '撤销中...' : '撤单'}
                      </button>
                    ) : ['filled', 'protected'].includes(order.status) ? (
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => requestAction('close-order', { order })}
                        disabled={actionLoading[`close-${order.id}`]}
                      >
                        {actionLoading[`close-${order.id}`] ? '平仓中...' : '手动平仓'}
                      </button>
                    ) : (
                      <span className="form-help">不可操作</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="section-header">
          <h3>任务日志</h3>
          <div className="action-group">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => fetchData({ silent: true, nextLogLimit: logLimit + 50 })}
            >
              加载更多
            </button>
          </div>
        </div>
        <div className="log-list">
          {logs.length === 0 ? (
            <div className="empty compact-empty">暂无日志</div>
          ) : (
            logs.map((log) => (
              <div key={log.id} className={`log-item ${getLogLevelClass(log.level)}`}>
                <span className="log-time">{formatShortTime(log.created_at)}</span>
                <span className={`log-level log-level-${log.level}`}>{log.level}</span>
                <span className="log-type">[{log.event_type}]</span>
                <span className="log-content">{log.content}</span>
              </div>
            ))
          )}
        </div>
        <div className="form-help mt-2">当前已加载 {logs.length} 条日志。</div>
      </div>

      {confirmState && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog-card" role="dialog" aria-modal="true">
            <h3>
              {confirmState.type === 'cancel-order' ? '确认撤销挂单' : confirmState.type === 'close-order' ? '确认手动平仓' : confirmState.type === 'pause' ? '确认暂停任务' : confirmState.type === 'stop' ? '确认停止任务' : '确认启动任务'}
            </h3>
            <p>
              {confirmState.type === 'cancel-order'
                ? '系统将调用 OKX 撤销未成交或部分成交挂单。已成交部分不会自动平仓。'
                : confirmState.type === 'close-order'
                ? '系统将调用后端的 /orders/:id/close 执行市价平仓，并写入 realized_pnl、close_price、closed_at、close_reason。'
                : confirmState.type === 'pause'
                  ? '暂停后不会继续开新仓，但已有持仓仍需关注。'
                  : confirmState.type === 'stop'
                    ? '停止会让任务退出执行态，不会自动删除历史订单和日志。'
                    : '启动后会进入真实交易流程，请确认策略和风险参数无误。'}
            </p>
            {confirmState.order && (
              <div className="dialog-highlight">
                <strong>{confirmState.order.symbol}</strong>
                <span>订单 {confirmState.order.id}</span>
              </div>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn btn-outline" onClick={() => setConfirmState(null)}>取消</button>
              <button
                type="button"
                className={confirmState.type === 'close-order' ? 'btn btn-danger' : 'btn btn-primary'}
                onClick={() => handleConfirmedAction().catch(handleActionError)}
              >
                确认
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default TaskDetail;
