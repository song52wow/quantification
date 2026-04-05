import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { apiKeyApi } from '../services/api';

function ApiKeyConfig() {
  const [apiKeys, setApiKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [testing, setTesting] = useState(false);

  const [formData, setFormData] = useState({
    api_key: '',
    secret_key: '',
    passphrase: '',
    remark: '',
    simulated: false,
  });

  const fetchApiKeys = async () => {
    try {
      const res = await apiKeyApi.getAll();
      setApiKeys(res.data.data || []);
    } catch (error) {
      console.error('Failed to fetch API keys:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchApiKeys();
  }, []);

  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      await apiKeyApi.create(formData);
      setShowForm(false);
      setFormData({ api_key: '', secret_key: '', passphrase: '', remark: '', simulated: false });
      fetchApiKeys();
    } catch (error) {
      alert(error.response?.data?.error || '保存失败');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('确定要删除这个 API Key 吗？')) return;
    try {
      await apiKeyApi.delete(id);
      fetchApiKeys();
    } catch (error) {
      alert('删除失败');
    }
  };

  const handleActivate = async (id) => {
    try {
      await apiKeyApi.activate(id);
      fetchApiKeys();
    } catch (error) {
      alert('激活失败');
    }
  };

  const handleTest = async () => {
    if (formData.simulated) {
      alert('模拟模式连接成功');
      return;
    }

    setTesting(true);
    try {
      const res = await apiKeyApi.test(formData);
      if (res.data.success) {
        alert('连接成功');
      } else {
        alert('连接失败: ' + res.data.message);
      }
    } catch (error) {
      alert('测试失败: ' + error.message);
    } finally {
      setTesting(false);
    }
  };

  if (loading && !showForm) return <div className="loading">加载中...</div>;

  return (
    <div>
      <div className="header">
        <div className="flex flex-center gap-4">
          <Link to="/"><button className="btn btn-outline">返回</button></Link>
          <h2>API Key 配置</h2>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>+ 添加 API Key</button>
      </div>

      {apiKeys.length === 0 && !showForm ? (
        <div className="card">
          <div className="empty">
            <p>暂无 API Key 配置</p>
            <p className="form-help mt-2">请添加 OKX API Key 以便执行交易</p>
          </div>
        </div>
      ) : (
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>交易所</th>
                <th>备注</th>
                <th>状态</th>
                <th>创建时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {apiKeys.map(key => (
                <tr key={key.id}>
                  <td>OKX</td>
                  <td>{key.remark || '-'}</td>
                  <td>
                    {key.is_active ? (
                      <span className="badge badge-success">已激活</span>
                    ) : (
                      <span className="badge badge-draft">未激活</span>
                    )}
                  </td>
                  <td>{new Date(key.created_at).toLocaleString()}</td>
                  <td>
                    <div className="flex gap-2">
                      {!key.is_active && (
                        <button className="btn btn-primary btn-sm" onClick={() => handleActivate(key.id)}>
                          激活
                        </button>
                      )}
                      <button className="btn btn-danger btn-sm" onClick={() => handleDelete(key.id)}>
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showForm && (
        <div className="card mt-4">
          <h3 className="mb-4">添加 API Key</h3>
          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label">
                <input
                  type="checkbox"
                  checked={formData.simulated}
                  onChange={e => handleChange('simulated', e.target.checked)}
                />
                模拟模式（不执行真实交易）
              </label>
              <p className="form-help">勾选后系统不会调用真实交易所 API</p>
            </div>

            {!formData.simulated && (
              <>
                <div className="form-group">
                  <label className="form-label">API Key *</label>
                  <input
                    className="input"
                    value={formData.api_key}
                    onChange={e => handleChange('api_key', e.target.value)}
                    placeholder="请输入 API Key"
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Secret Key *</label>
                  <input
                    className="input"
                    type="password"
                    value={formData.secret_key}
                    onChange={e => handleChange('secret_key', e.target.value)}
                    placeholder="请输入 Secret Key"
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Passphrase</label>
                  <input
                    className="input"
                    value={formData.passphrase}
                    onChange={e => handleChange('passphrase', e.target.value)}
                    placeholder="请输入 Passphrase（可选）"
                  />
                </div>
              </>
            )}

            <div className="form-group">
              <label className="form-label">备注</label>
              <input
                className="input"
                value={formData.remark}
                onChange={e => handleChange('remark', e.target.value)}
                placeholder="备注信息（可选）"
              />
            </div>

            <div className="flex gap-2 mt-4">
              <button type="button" className="btn btn-outline" onClick={handleTest} disabled={testing}>
                {testing ? '测试中...' : '测试连接'}
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? '保存中...' : '保存'}
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setShowForm(false)}>
                取消
              </button>
            </div>
          </form>

          <div className="mt-4 p-4 bg-yellow-50 border border-yellow-200 rounded">
            <h4 className="font-medium text-yellow-800 mb-2">安全提示</h4>
            <ul className="list-disc list-inside text-sm text-yellow-700 space-y-1">
              <li>API Key 将会加密存储在本地数据库中</li>
              <li>建议仅开通现货交易权限，不要开启提现权限</li>
              <li>定期更换 API Key 以保障账户安全</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

export default ApiKeyConfig;