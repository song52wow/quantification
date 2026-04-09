import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiKeyApi } from '../services/api';

function ApiKeyConfig() {
  const [apiKeys, setApiKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [actionLoading, setActionLoading] = useState({});
  const [feedback, setFeedback] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [formData, setFormData] = useState({
    api_key: '',
    secret_key: '',
    passphrase: '',
    remark: '',
    simulated: false,
  });

  const fetchApiKeys = async () => {
    try {
      const response = await apiKeyApi.getAll();
      setApiKeys(response.data.data || []);
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || '加载 API Key 失败' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchApiKeys();
  }, []);

  const handleChange = (field, value) => {
    setFormData((current) => ({ ...current, [field]: value }));
  };

  const resetForm = () => {
    setFormData({ api_key: '', secret_key: '', passphrase: '', remark: '', simulated: false });
    setShowForm(false);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      await apiKeyApi.create(formData);
      resetForm();
      setFeedback({ type: 'success', message: 'API Key 已保存' });
      await fetchApiKeys();
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    setActionLoading((current) => ({ ...current, [`delete-${id}`]: true }));
    setFeedback(null);
    try {
      await apiKeyApi.delete(id);
      setFeedback({ type: 'warning', message: 'API Key 已删除' });
      await fetchApiKeys();
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || '删除失败' });
    } finally {
      setActionLoading((current) => ({ ...current, [`delete-${id}`]: false }));
      setConfirmDeleteId(null);
    }
  };

  const handleActivate = async (id) => {
    setActionLoading((current) => ({ ...current, [`activate-${id}`]: true }));
    setFeedback(null);
    try {
      await apiKeyApi.activate(id);
      setFeedback({ type: 'success', message: '已激活该 API Key' });
      await fetchApiKeys();
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || '激活失败' });
    } finally {
      setActionLoading((current) => ({ ...current, [`activate-${id}`]: false }));
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const response = await apiKeyApi.test(formData);
      if (response.data.success) {
        setFeedback({ type: 'success', message: response.data.message || '连接成功' });
      } else {
        setFeedback({ type: 'error', message: response.data.message || response.data.error || '连接失败' });
      }
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || error.response?.data?.message || '测试失败' });
    } finally {
      setTesting(false);
    }
  };

  if (loading && !showForm) return <div className="loading">加载中...</div>;

  return (
    <div className="page-stack">
      <div className="header">
        <div className="page-title-row">
          <Link to="/">
            <button className="btn btn-outline">返回列表</button>
          </Link>
          <div>
            <h2>API Key 配置</h2>
            <p className="section-subtitle">测试请求始终会走后端 `/apikeys/test`，不再提供前端伪成功捷径。</p>
          </div>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>+ 添加 API Key</button>
      </div>

      {feedback && <div className={`inline-feedback inline-feedback-${feedback.type}`}>{feedback.message}</div>}

      {apiKeys.length === 0 && !showForm ? (
        <div className="card">
          <div className="empty">
            <p>暂无 API Key 配置</p>
            <p className="form-help mt-2">请添加 OKX API Key 以便执行交易。</p>
          </div>
        </div>
      ) : (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>交易所</th>
                <th>备注</th>
                <th>模式</th>
                <th>状态</th>
                <th>创建时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {apiKeys.map((key) => (
                <tr key={key.id}>
                  <td>{key.exchange || 'OKX'}</td>
                  <td>{key.remark || '-'}</td>
                  <td>{key.simulated ? '模拟' : '真实'}</td>
                  <td>{key.is_active ? <span className="badge badge-success">已激活</span> : <span className="badge badge-draft">未激活</span>}</td>
                  <td>{new Date(key.created_at).toLocaleString()}</td>
                  <td>
                    <div className="action-group">
                      {!key.is_active && (
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => handleActivate(key.id)}
                          disabled={actionLoading[`activate-${key.id}`]}
                        >
                          {actionLoading[`activate-${key.id}`] ? '激活中...' : '激活'}
                        </button>
                      )}
                      <button className="btn btn-danger btn-sm" onClick={() => setConfirmDeleteId(key.id)}>删除</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showForm && (
        <div className="card">
          <h3 className="mb-4">添加 API Key</h3>
          <form onSubmit={handleSubmit} className="page-stack">
            <div className="form-group">
              <label className="form-label">
                <input type="checkbox" checked={formData.simulated} onChange={(event) => handleChange('simulated', event.target.checked)} />
                OKX 模拟盘（Demo Trading）
              </label>
              <p className="form-help">勾选后会发送 x-simulated-trading: 1 header，连接 OKX 模拟盘环境。API Key 需在 OKX 模拟盘中创建。</p>
            </div>

            <div className="grid-2 responsive-grid">
              <div className="form-group">
                <label className="form-label">API Key {!formData.simulated && '*'}</label>
                <input
                  className="input"
                  value={formData.api_key}
                  onChange={(event) => handleChange('api_key', event.target.value)}
                  placeholder="请输入 API Key"
                  required={!formData.simulated}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Secret Key {!formData.simulated && '*'}</label>
                <input
                  className="input"
                  type="password"
                  value={formData.secret_key}
                  onChange={(event) => handleChange('secret_key', event.target.value)}
                  placeholder="请输入 Secret Key"
                  required={!formData.simulated}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Passphrase {!formData.simulated && '*'}</label>
                <input
                  className="input"
                  type="password"
                  value={formData.passphrase}
                  onChange={(event) => handleChange('passphrase', event.target.value)}
                  placeholder="创建 API Key 时设置的密码"
                  required={!formData.simulated}
                />
              </div>
              <div className="form-group">
                <label className="form-label">备注</label>
                <input className="input" value={formData.remark} onChange={(event) => handleChange('remark', event.target.value)} placeholder="可选" />
              </div>
            </div>

            <div className="action-group">
              <button type="button" className="btn btn-outline" onClick={handleTest} disabled={testing}>
                {testing ? '测试中...' : '测试连接'}
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? '保存中...' : '保存'}
              </button>
              <button type="button" className="btn btn-outline" onClick={resetForm}>取消</button>
            </div>
          </form>

          <div className="helper-panel mt-4">
            <strong>安全提示</strong>
            <p>后端已改为依赖 `ENCRYPTION_KEY` 加密存储；仍建议只开现货交易权限，不开放提现权限。</p>
          </div>
        </div>
      )}

      {confirmDeleteId && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog-card" role="dialog" aria-modal="true">
            <h3>确认删除 API Key</h3>
            <p>删除后相关任务可能无法继续启动。该操作不可撤销。</p>
            <div className="dialog-actions">
              <button type="button" className="btn btn-outline" onClick={() => setConfirmDeleteId(null)}>取消</button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => handleDelete(confirmDeleteId)}
                disabled={actionLoading[`delete-${confirmDeleteId}`]}
              >
                {actionLoading[`delete-${confirmDeleteId}`] ? '删除中...' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ApiKeyConfig;
