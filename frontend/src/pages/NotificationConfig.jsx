import { useState, useEffect } from 'react';
import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export default function NotificationConfig() {
  const [config, setConfig] = useState({ enabled: false, channelId: '', notifyLevel: 'signal', lastTestResult: '', lastTestAt: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // 加载配置
  useEffect(() => {
    axios.get(`${API_URL}/api/notification/telegram/config`)
      .then(res => {
        if (res.data.success) {
          setConfig(res.data.data);
        }
      })
      .catch(err => setError('加载配置失败'))
      .finally(() => setLoading(false));
  }, []);

  // 保存配置
  const handleSave = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await axios.post(`${API_URL}/api/notification/telegram/config`, {
        enabled: config.enabled,
        channelId: config.channelId,
        notifyLevel: config.notifyLevel,
      });
      if (res.data.success) {
        setMessage('配置已保存');
      } else {
        setError(res.data.error || '保存失败');
      }
    } catch (err) {
      setError(err.response?.data?.error || '保存失败');
    }
    setSaving(false);
  };

  // 测试连接
  const handleTest = async () => {
    if (!config.channelId) {
      setError('请先输入频道 ID');
      return;
    }
    setTesting(true);
    setError('');
    setMessage('');
    try {
      const res = await axios.post(`${API_URL}/api/notification/telegram/test`, {
        channelId: config.channelId,
      });
      if (res.data.success) {
        setMessage(res.data.message);
      } else {
        setError(res.data.message || '测试失败');
      }
    } catch (err) {
      setError(err.response?.data?.error || '测试失败');
    }
    setTesting(false);
  };

  if (loading) return <div className="loading">加载中...</div>;

  return (
    <div className="card">
      <h2 className="mb-4">Telegram 通知配置</h2>

      <div className="form-group">
        <label className="flex-center gap-2">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={e => setConfig({ ...config, enabled: e.target.checked })}
          />
          启用 Telegram 通知
        </label>
      </div>

      <div className="form-group">
        <label className="form-label">频道 ID</label>
        <input
          type="text"
          className="input"
          placeholder="例如: -1001234567890 或 -1001234567890/123 (话题)"
          value={config.channelId}
          onChange={e => setConfig({ ...config, channelId: e.target.value })}
          disabled={!config.enabled}
        />
        <div className="form-help">
          频道 ID 格式为数字（可带负号），话题格式：频道ID/话题ID
        </div>
      </div>

      <div className="form-group">
        <label className="form-label">通知级别</label>
        <select
          className="input"
          value={config.notifyLevel}
          onChange={e => setConfig({ ...config, notifyLevel: e.target.value })}
          disabled={!config.enabled}
        >
          <option value="always">每次执行都通知（含策略评估详情）</option>
          <option value="signal">仅信号触发时通知</option>
          <option value="order">触发 + 下单 + 平仓时通知</option>
        </select>
        <div className="form-help">
          控制 Telegram 日志通知的频率，详情包含具体指标数值和策略匹配情况
        </div>
      </div>

      <div className="flex gap-2 mb-4">
        <button
          className="btn btn-primary"
          onClick={handleTest}
          disabled={testing || !config.enabled || !config.channelId}
        >
          {testing ? '测试中...' : '测试连接'}
        </button>
        <button
          className="btn btn-success"
          onClick={handleSave}
          disabled={saving}
        >
          {saving ? '保存中...' : '保存配置'}
        </button>
      </div>

      {message && <div className="badge badge-success mb-4">{message}</div>}
      {error && <div className="badge badge-error mb-4">{error}</div>}

      {config.lastTestAt && (
        <div className="form-help mt-4">
          最近测试: {config.lastTestAt} - {config.lastTestResult || '无结果'}
        </div>
      )}
    </div>
  );
}