import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { notificationApi } from '../services/api';

export default function NotificationConfig() {
  const [config, setConfig] = useState({
    enabled: false,
    channelId: '',
    notifyLevel: 'signal',
    lastTestResult: '',
    lastTestAt: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    notificationApi.getConfig()
      .then((response) => {
        if (response.data.success) {
          setConfig(response.data.data);
        }
      })
      .catch((error) => setFeedback({ type: 'error', message: error.response?.data?.error || '加载配置失败' }))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const response = await notificationApi.saveConfig({
        enabled: config.enabled,
        channelId: config.channelId,
        notifyLevel: config.notifyLevel,
      });
      if (response.data.success) {
        setFeedback({ type: 'success', message: '配置已保存' });
      } else {
        setFeedback({ type: 'error', message: response.data.error || '保存失败' });
      }
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const response = await notificationApi.test({ channelId: config.channelId });
      if (response.data.success) {
        setFeedback({ type: 'success', message: response.data.message || '测试成功' });
      } else {
        setFeedback({ type: 'error', message: response.data.message || '测试失败' });
      }
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || '测试失败' });
    } finally {
      setTesting(false);
    }
  };

  if (loading) return <div className="loading">加载中...</div>;

  return (
    <div className="page-stack">
      <div className="header">
        <div className="page-title-row">
          <Link to="/">
            <button className="btn btn-outline">返回列表</button>
          </Link>
          <div>
            <h2>Telegram 通知配置</h2>
            <p className="section-subtitle">禁用时保留配置内容，但界面会明确标识为只读未生效状态。</p>
          </div>
        </div>
      </div>

      {feedback && <div className={`inline-feedback inline-feedback-${feedback.type}`}>{feedback.message}</div>}

      <div className="card">
        <div className="form-group">
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(event) => setConfig({ ...config, enabled: event.target.checked })}
            />
            <div>
              <strong>启用 Telegram 通知</strong>
              <div className="form-help">{config.enabled ? '当前配置会参与真实通知发送。' : '当前为禁用状态，下面字段仅保留草稿，不会发送通知。'}</div>
            </div>
          </label>
        </div>

        <div className={`disabled-panel ${config.enabled ? '' : 'disabled-panel-active'}`}>
          <div className="grid-2 responsive-grid">
            <div className="form-group">
              <label className="form-label">频道 ID</label>
              <input
                type="text"
                className="input"
                placeholder="例如 -1001234567890 或 -1001234567890/123"
                value={config.channelId}
                onChange={(event) => setConfig({ ...config, channelId: event.target.value })}
                disabled={!config.enabled}
              />
              <div className="form-help">格式为数字（可带负号），支持 `频道ID/话题ID`。</div>
            </div>

            <div className="form-group">
              <label className="form-label">通知级别</label>
              <select
                className="select"
                value={config.notifyLevel}
                onChange={(event) => setConfig({ ...config, notifyLevel: event.target.value })}
                disabled={!config.enabled}
              >
                <option value="always">每次执行都通知（含策略评估详情）</option>
                <option value="signal">仅信号触发时通知</option>
                <option value="order">触发 + 下单 + 平仓时通知</option>
              </select>
              <div className="form-help">禁用时字段会保留，但不会提交为有效通知行为。</div>
            </div>
          </div>
        </div>

        <div className="action-group">
          <button className="btn btn-outline" onClick={handleTest} disabled={testing || !config.enabled || !config.channelId}>
            {testing ? '测试中...' : '测试连接'}
          </button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? '保存中...' : '保存配置'}
          </button>
        </div>

        {!config.enabled && (
          <div className="helper-panel mt-4">
            <strong>当前已禁用</strong>
            <p>字段内容仍然保留。重新启用后会继续使用当前频道 ID 和通知级别。</p>
          </div>
        )}

        {config.lastTestAt && (
          <div className="form-help mt-4">
            最近测试：{config.lastTestAt} · {config.lastTestResult || '无结果'}
          </div>
        )}
      </div>
    </div>
  );
}
