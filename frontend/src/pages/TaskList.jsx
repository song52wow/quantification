import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { orderApi, riskApi, taskApi } from '../services/api';

const TASK_STATUS_LABELS = {
  draft: '草稿',
  running: '运行中',
  paused: '已暂停',
  paused_risk: '风控暂停',
  stopped: '已停止',
  error: '异常',
};

const ACTION_COPY = {
  start: { title: '确认启动任务', detail: '启动后将进入真实资金交易流程。请逐项核对交易对、方向、单笔金额、任务风控和全局风控。', confirmLabel: '确认启动' },
  pause: { title: '确认暂停任务', detail: '暂停后不会再继续开新仓，但已有订单和持仓仍需继续监控。', confirmLabel: '确认暂停' },
  stop: { title: '确认停止任务', detail: '停止会让任务退出执行状态。该操作不会自动清理关联订单与日志。', confirmLabel: '确认停止' },
  delete: { title: '确认删除任务', detail: '后端当前仍不会清理关联订单和日志。删除前请确认你接受保留孤儿数据的风险。', confirmLabel: '仍然删除' },
  emergencyStop: { title: '确认紧急停止', detail: '这会暂停所有运行中的任务，并尝试撤销交易所挂单。仅在需要立刻止血时使用。', confirmLabel: '执行紧急停止' },
  emergencyResume: { title: '解除紧急停止', detail: '解除后系统允许重新启动任务，但不会自动恢复原先运行状态。', confirmLabel: '解除紧急停止' },
};

const formatDateTime = (value) => (value ? new Date(value).toLocaleString() : '-');
const formatNumber = (value, digits = 2) => (
  Number.isFinite(Number(value)) ? Number(value).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '-'
);
const parseRiskConfig = (value) => {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

function TaskList() {
  const [tasks, setTasks] = useState([]);
  const [riskStatus, setRiskStatus] = useState(null);
  const [positions, setPositions] = useState([]);
  const [pnlSummary, setPnlSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [actionLoading, setActionLoading] = useState({});
  const [confirmState, setConfirmState] = useState(null);
  const [emergencyPassword, setEmergencyPassword] = useState('');

  const activePositions = useMemo(() => positions.filter((position) => Number(position.quantity) > 0), [positions]);

  const showFeedback = (type, message) => {
    setFeedback({ type, message });
  };

  const withActionLoading = async (key, runner) => {
    setActionLoading((current) => ({ ...current, [key]: true }));
    try {
      await runner();
    } finally {
      setActionLoading((current) => ({ ...current, [key]: false }));
    }
  };

  const fetchAll = async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const [tasksRes, riskRes, positionsRes, pnlRes] = await Promise.all([
        taskApi.getAll(),
        riskApi.getStatus(),
        orderApi.getPositionsOverview(),
        orderApi.getPnlSummary(),
      ]);
      setTasks((tasksRes.data.data || []).map((task) => ({ ...task, risk_config: parseRiskConfig(task.risk_config) })));
      setRiskStatus(riskRes.data.data || null);
      setPositions(positionsRes.data.data || []);
      setPnlSummary(pnlRes.data.data || null);
    } catch (error) {
      showFeedback('error', error.response?.data?.error || '加载任务概览失败');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const requestAction = (type, task) => {
    setConfirmState({ type, task });
  };

  const executeConfirmedAction = async () => {
    if (!confirmState) return;

    const { type, task } = confirmState;
    setConfirmState(null);

    if (type === 'start') {
      await withActionLoading(`task-${task.id}-start`, async () => {
        await taskApi.start(task.id);
        showFeedback('success', `任务“${task.name}”已启动`);
        await fetchAll({ silent: true });
      });
      return;
    }

    if (type === 'pause') {
      await withActionLoading(`task-${task.id}-pause`, async () => {
        await taskApi.pause(task.id);
        showFeedback('success', `任务“${task.name}”已暂停`);
        await fetchAll({ silent: true });
      });
      return;
    }

    if (type === 'stop') {
      await withActionLoading(`task-${task.id}-stop`, async () => {
        await taskApi.stop(task.id);
        showFeedback('success', `任务“${task.name}”已停止`);
        await fetchAll({ silent: true });
      });
      return;
    }

    if (type === 'delete') {
      await withActionLoading(`task-${task.id}-delete`, async () => {
        await taskApi.delete(task.id);
        showFeedback('warning', `任务“${task.name}”已删除。关联订单和日志当前仍可能保留。`);
        await fetchAll({ silent: true });
      });
      return;
    }

    if (type === 'emergencyStop') {
      await withActionLoading('emergency-stop', async () => {
        const response = await riskApi.emergencyStop();
        const paused = response.data?.data?.tasks_paused ?? 0;
        showFeedback('warning', `已执行紧急停止，暂停 ${paused} 个任务`);
        await fetchAll({ silent: true });
      });
      return;
    }

    if (type === 'emergencyResume') {
      await withActionLoading('emergency-resume', async () => {
        await riskApi.emergencyResume({ password: emergencyPassword });
        setEmergencyPassword('');
        showFeedback('success', '已解除紧急停止，可手动恢复需要继续运行的任务');
        await fetchAll({ silent: true });
      });
    }
  };

  const handleActionError = (error) => {
    showFeedback('error', error.response?.data?.error || '操作失败');
  };

  const getStatusBadge = (status) => (
    <span className={`badge badge-${status}`}>{TASK_STATUS_LABELS[status] || status}</span>
  );

  const renderTaskActions = (task) => {
    const isDraft = task.status === 'draft';
    const canResume = task.status === 'paused' || task.status === 'paused_risk';

    return (
      <div className="action-group">
        {isDraft && (
          <button
            className="btn btn-success btn-sm"
            onClick={() => requestAction('start', task)}
            disabled={actionLoading[`task-${task.id}-start`]}
          >
            {actionLoading[`task-${task.id}-start`] ? '启动中...' : '启动'}
          </button>
        )}
        {task.status === 'running' && (
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => requestAction('pause', task)}
            disabled={actionLoading[`task-${task.id}-pause`]}
          >
            {actionLoading[`task-${task.id}-pause`] ? '暂停中...' : '暂停'}
          </button>
        )}
        {canResume && (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => requestAction('start', task)}
            disabled={actionLoading[`task-${task.id}-start`] || (task.status === 'paused_risk' && riskStatus?.emergency_stop)}
            title={task.status === 'paused_risk' && riskStatus?.emergency_stop ? '系统仍处于紧急停止状态' : ''}
          >
            {actionLoading[`task-${task.id}-start`] ? '恢复中...' : '恢复'}
          </button>
        )}
        {!['draft', 'stopped'].includes(task.status) && (
          <button
            className="btn btn-outline btn-sm"
            onClick={() => requestAction('stop', task)}
            disabled={actionLoading[`task-${task.id}-stop`]}
          >
            {actionLoading[`task-${task.id}-stop`] ? '停止中...' : '停止'}
          </button>
        )}
        <Link to={`/tasks/${task.id}`}>
          <button className="btn btn-outline btn-sm">详情</button>
        </Link>
        <Link to={`/tasks/${task.id}/edit`}>
          <button className="btn btn-outline btn-sm">编辑</button>
        </Link>
        <button
          className="btn btn-danger btn-sm"
          onClick={() => requestAction('delete', task)}
          disabled={actionLoading[`task-${task.id}-delete`]}
        >
          {actionLoading[`task-${task.id}-delete`] ? '删除中...' : '删除'}
        </button>
      </div>
    );
  };

  if (loading) return <div className="loading">加载中...</div>;

  return (
    <div className="page-stack">
      <div className="header">
        <div>
          <h2>任务列表</h2>
          <p className="section-subtitle">管理自动交易任务、全局风控、持仓与已实现盈亏。</p>
        </div>
        <div className="action-group">
          <button className="btn btn-outline" onClick={() => fetchAll({ silent: true })} disabled={refreshing}>
            {refreshing ? '刷新中...' : '刷新'}
          </button>
          <Link to="/tasks/new">
            <button className="btn btn-primary">+ 创建任务</button>
          </Link>
        </div>
      </div>

      {feedback && (
        <div className={`inline-feedback inline-feedback-${feedback.type}`}>
          <span>{feedback.message}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFeedback(null)}>关闭</button>
        </div>
      )}

      <div className="grid-4 responsive-grid">
        <div className="card summary-card">
          <span className="summary-label">今日已实现 PnL</span>
          <strong className={Number(pnlSummary?.today_realized_pnl) >= 0 ? 'text-success' : 'text-danger'}>
            {formatNumber(pnlSummary?.today_realized_pnl)} USDT
          </strong>
        </div>
        <div className="card summary-card">
          <span className="summary-label">累计已实现 PnL</span>
          <strong className={Number(pnlSummary?.total_realized_pnl) >= 0 ? 'text-success' : 'text-danger'}>
            {formatNumber(pnlSummary?.total_realized_pnl)} USDT
          </strong>
        </div>
        <div className="card summary-card">
          <span className="summary-label">当前持仓数</span>
          <strong>{activePositions.length}</strong>
        </div>
        <div className="card summary-card">
          <span className="summary-label">订单统计</span>
          <strong>{pnlSummary?.closed_orders || 0} / {pnlSummary?.total_orders || 0} 已闭环</strong>
        </div>
      </div>

      <div className="grid-2 responsive-grid">
        <div className="card risk-card">
          <div className="section-header">
            <h3>风控状态</h3>
            <div className="action-group">
              {riskStatus?.emergency_stop ? (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => requestAction('emergencyResume')}
                  disabled={actionLoading['emergency-resume']}
                >
                  {actionLoading['emergency-resume'] ? '处理中...' : '解除紧急停止'}
                </button>
              ) : (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => requestAction('emergencyStop')}
                  disabled={actionLoading['emergency-stop']}
                >
                  {actionLoading['emergency-stop'] ? '执行中...' : '紧急停止'}
                </button>
              )}
            </div>
          </div>
          <div className="risk-summary">
            <div className="risk-stat">
              <span className="summary-label">状态</span>
              <strong>{riskStatus?.emergency_stop ? '已触发紧急停止' : '正常'}</strong>
            </div>
            <div className="risk-stat">
              <span className="summary-label">当前敞口</span>
              <strong>{formatNumber(riskStatus?.current_exposure_usdt)} USDT</strong>
            </div>
            <div className="risk-stat">
              <span className="summary-label">全局敞口上限</span>
              <strong>{formatNumber(riskStatus?.max_global_exposure_usdt)} USDT</strong>
            </div>
            <div className="risk-stat">
              <span className="summary-label">每日亏损熔断</span>
              <strong>{formatNumber(riskStatus?.max_daily_loss_usdt)} USDT</strong>
            </div>
          </div>
          {riskStatus?.emergency_stop_at && (
            <p className="form-help mt-2">最近触发时间：{formatDateTime(riskStatus.emergency_stop_at)}</p>
          )}
        </div>

        <div className="card">
          <div className="section-header">
            <h3>持仓概览</h3>
            <span className="form-help">后端当前按已成交订单聚合持仓。</span>
          </div>
          {activePositions.length === 0 ? (
            <div className="empty compact-empty">暂无持仓</div>
          ) : (
            <div className="stack-sm">
              {activePositions.map((position) => (
                <div key={`${position.symbol}-${position.side}`} className="position-row">
                  <div>
                    <strong>{position.symbol}</strong>
                    <div className="form-help">{position.side === 'buy' ? '多头现货' : '卖出方向'}</div>
                  </div>
                  <div className="position-metrics">
                    <span>数量 {formatNumber(position.quantity, 6)}</span>
                    <span>成本 {formatNumber(position.avg_cost)} </span>
                    <span>市值 {formatNumber(position.market_value)} USDT</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {tasks.length === 0 ? (
        <div className="empty card">
          <p>暂无任务</p>
          <p className="form-help mt-2">可以从“创建任务”进入新建流程，并配置新的风险参数。</p>
          <Link to="/tasks/new">
            <button className="btn btn-primary mt-4">创建第一个任务</button>
          </Link>
        </div>
      ) : (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>任务名称</th>
                <th>交易对</th>
                <th>周期</th>
                <th>方向</th>
                <th>状态</th>
                <th>任务风控</th>
                <th>最近执行</th>
                <th>最近信号</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.id}>
                  <td>
                    <Link to={`/tasks/${task.id}`}>{task.name}</Link>
                  </td>
                  <td>{task.symbol}</td>
                  <td>{task.interval}</td>
                  <td>{task.side === 'buy' ? '买入' : '卖出'}</td>
                  <td>{getStatusBadge(task.status)}</td>
                  <td>
                    {task.risk_config?.max_task_position_usdt
                      ? `单任务 ${formatNumber(task.risk_config.max_task_position_usdt)} USDT`
                      : '未配置'}
                  </td>
                  <td>{formatDateTime(task.last_run_at)}</td>
                  <td className="cell-wrap">{task.last_signal || '-'}</td>
                  <td>{renderTaskActions(task)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {confirmState && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog-card" role="dialog" aria-modal="true">
            <h3>{ACTION_COPY[confirmState.type].title}</h3>
            <p>{ACTION_COPY[confirmState.type].detail}</p>
            {confirmState.task && (
              <div className="dialog-highlight">
                <strong>{confirmState.task.name}</strong>
                <span>{confirmState.task.symbol} · {confirmState.task.side === 'buy' ? '买入' : '卖出'} · {TASK_STATUS_LABELS[confirmState.task.status] || confirmState.task.status}</span>
                {confirmState.type === 'start' && (
                  <>
                    <span>实盘确认：{confirmState.task.live_confirmed ? '已确认' : '未确认，后端将拒绝启动'}</span>
                    <span>下单金额：{confirmState.task.amount ? `${formatNumber(confirmState.task.amount)} USDT` : `数量 ${formatNumber(confirmState.task.quantity, 6)}`}</span>
                    <span>任务上限：{confirmState.task.risk_config?.max_task_position_usdt ? `${formatNumber(confirmState.task.risk_config.max_task_position_usdt)} USDT` : '未配置'}</span>
                    <span>全局上限：{riskStatus?.max_global_exposure_usdt ? `${formatNumber(riskStatus.max_global_exposure_usdt)} USDT` : '未配置'}</span>
                  </>
                )}
              </div>
            )}
            {confirmState.type === 'emergencyResume' && (
              <div className="form-group mt-4">
                <label className="form-label">紧急恢复密码</label>
                <input
                  className="input"
                  type="password"
                  value={emergencyPassword}
                  onChange={(event) => setEmergencyPassword(event.target.value)}
                  placeholder="输入 EMERGENCY_PASSWORD 或登录密码"
                />
              </div>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn btn-outline" onClick={() => { setConfirmState(null); setEmergencyPassword(''); }}>取消</button>
              <button
                type="button"
                className={confirmState.type === 'delete' || confirmState.type === 'emergencyStop' ? 'btn btn-danger' : 'btn btn-primary'}
                onClick={() => executeConfirmedAction().catch(handleActionError)}
                disabled={confirmState.type === 'emergencyResume' && !emergencyPassword}
              >
                {ACTION_COPY[confirmState.type].confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default TaskList;
