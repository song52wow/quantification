import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { taskApi, indicatorApi } from '../services/api';

function TaskForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = Boolean(id);

  const [loading, setLoading] = useState(false);
  const [symbols, setSymbols] = useState([]);
  const [intervals, setIntervals] = useState([]);
  const [indicators, setIndicators] = useState([]);

  const [formData, setFormData] = useState({
    name: '',
    symbol: 'BTC-USDT',
    interval: '1H',
    side: 'buy',
    order_type: 'limit',
    price_type: 'fixed',
    price_value: '',
    quantity: '',
    amount: '',
    take_profit_enabled: false,
    take_profit_type: 'percentage',
    take_profit_value: '',
    stop_loss_enabled: false,
    stop_loss_type: 'percentage',
    stop_loss_value: '',
    strategy_config: {
      indicator: 'RSI',
      period: 14,
      threshold: 30,
      condition: 'below',
    },
  });

  useEffect(() => {
    loadOptions();
    if (isEdit) {
      loadTask();
    }
  }, [id]);

  const loadOptions = async () => {
    try {
      const [symRes, intRes, indRes] = await Promise.all([
        indicatorApi.getSymbols(),
        indicatorApi.getSupportedIntervals(),
        indicatorApi.getSupportedIndicators(),
      ]);
      setSymbols(symRes.data.data || []);
      setIntervals(intRes.data.data || []);
      setIndicators(indRes.data.data || []);
    } catch (error) {
      console.error('Failed to load options:', error);
    }
  };

  const loadTask = async () => {
    try {
      const res = await taskApi.getById(id);
      const task = res.data.data;
      setFormData({
        ...task,
        strategy_config: task.strategy_config || {
          indicator: 'RSI',
          period: 14,
          threshold: 30,
          condition: 'below',
        },
        take_profit_enabled: Boolean(task.take_profit_enabled),
        stop_loss_enabled: Boolean(task.stop_loss_enabled),
      });
    } catch (error) {
      alert('加载任务失败');
      navigate('/');
    }
  };

  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleStrategyChange = (field, value) => {
    setFormData(prev => ({
      ...prev,
      strategy_config: { ...prev.strategy_config, [field]: value },
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      const data = {
        ...formData,
        price_value: formData.price_value ? parseFloat(formData.price_value) : null,
        quantity: formData.quantity ? parseFloat(formData.quantity) : null,
        amount: formData.amount ? parseFloat(formData.amount) : null,
        take_profit_value: formData.take_profit_value ? parseFloat(formData.take_profit_value) : null,
        stop_loss_value: formData.stop_loss_value ? parseFloat(formData.stop_loss_value) : null,
      };

      if (isEdit) {
        await taskApi.update(id, data);
      } else {
        await taskApi.create(data);
      }
      navigate('/');
    } catch (error) {
      alert(error.response?.data?.error || '保存失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="header">
        <h2>{isEdit ? '编辑任务' : '创建任务'}</h2>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="card">
          <h3 className="mb-4">基础配置</h3>
          <div className="grid-2">
            <div className="form-group">
              <label className="form-label">任务名称 *</label>
              <input
                className="input"
                value={formData.name}
                onChange={e => handleChange('name', e.target.value)}
                placeholder="请输入任务名称"
                required
              />
            </div>
            <div className="form-group">
              <label className="form-label">交易对 *</label>
              <select
                className="select"
                value={formData.symbol}
                onChange={e => handleChange('symbol', e.target.value)}
              >
                {symbols.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">K线周期 *</label>
              <select
                className="select"
                value={formData.interval}
                onChange={e => handleChange('interval', e.target.value)}
              >
                {intervals.map(i => (
                  <option key={i.value} value={i.value}>{i.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">交易方向 *</label>
              <select
                className="select"
                value={formData.side}
                onChange={e => handleChange('side', e.target.value)}
              >
                <option value="buy">买入</option>
                <option value="sell">卖出</option>
              </select>
            </div>
          </div>
        </div>

        <div className="card">
          <h3 className="mb-4">策略配置</h3>
          <div className="grid-2">
            <div className="form-group">
              <label className="form-label">指标类型</label>
              <select
                className="select"
                value={formData.strategy_config.indicator}
                onChange={e => handleStrategyChange('indicator', e.target.value)}
              >
                {indicators.map(i => (
                  <option key={i.name} value={i.name}>{i.name}</option>
                ))}
              </select>
            </div>
            {formData.strategy_config.indicator === 'RSI' && (
              <>
                <div className="form-group">
                  <label className="form-label">RSI 周期</label>
                  <input
                    className="input"
                    type="number"
                    value={formData.strategy_config.period}
                    onChange={e => handleStrategyChange('period', parseInt(e.target.value))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">阈值</label>
                  <input
                    className="input"
                    type="number"
                    value={formData.strategy_config.threshold}
                    onChange={e => handleStrategyChange('threshold', parseInt(e.target.value))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">条件</label>
                  <select
                    className="select"
                    value={formData.strategy_config.condition}
                    onChange={e => handleStrategyChange('condition', e.target.value)}
                  >
                    <option value="below">低于</option>
                    <option value="above">高于</option>
                  </select>
                </div>
              </>
            )}
            {formData.strategy_config.indicator === 'EMA' && (
              <div className="form-group">
                <label className="form-label">EMA 周期</label>
                <input
                  className="input"
                  type="number"
                  value={formData.strategy_config.period}
                  onChange={e => handleStrategyChange('period', parseInt(e.target.value))}
                />
              </div>
            )}
            {formData.strategy_config.indicator === 'MACD' && (
              <div className="grid-3">
                <div className="form-group">
                  <label className="form-label">快线周期</label>
                  <input
                    className="input"
                    type="number"
                    value={formData.strategy_config.fast_period || 12}
                    onChange={e => handleStrategyChange('fast_period', parseInt(e.target.value))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">慢线周期</label>
                  <input
                    className="input"
                    type="number"
                    value={formData.strategy_config.slow_period || 26}
                    onChange={e => handleStrategyChange('slow_period', parseInt(e.target.value))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">信号线周期</label>
                  <input
                    className="input"
                    type="number"
                    value={formData.strategy_config.signal_period || 9}
                    onChange={e => handleStrategyChange('signal_period', parseInt(e.target.value))}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <h3 className="mb-4">交易配置</h3>
          <div className="grid-2">
            <div className="form-group">
              <label className="form-label">订单类型</label>
              <select
                className="select"
                value={formData.order_type}
                onChange={e => handleChange('order_type', e.target.value)}
              >
                <option value="limit">限价单</option>
                <option value="market">市价单</option>
              </select>
            </div>
            {formData.order_type === 'limit' && (
              <>
                <div className="form-group">
                  <label className="form-label">价格类型</label>
                  <select
                    className="select"
                    value={formData.price_type}
                    onChange={e => handleChange('price_type', e.target.value)}
                  >
                    <option value="fixed">固定价格</option>
                    <option value="percentage">相对现价</option>
                  </select>
                </div>
                {formData.price_type === 'fixed' ? (
                  <div className="form-group">
                    <label className="form-label">委托价格</label>
                    <input
                      className="input"
                      type="number"
                      step="0.01"
                      value={formData.price_value}
                      onChange={e => handleChange('price_value', e.target.value)}
                      placeholder="请输入价格"
                    />
                  </div>
                ) : (
                  <div className="form-group">
                    <label className="form-label">相对现价百分比</label>
                    <input
                      className="input"
                      type="number"
                      step="0.01"
                      value={formData.price_value}
                      onChange={e => handleChange('price_value', e.target.value)}
                      placeholder="如: 0.5 表示低于现价0.5%"
                    />
                  </div>
                )}
              </>
            )}
            <div className="form-group">
              <label className="form-label">下单数量</label>
              <input
                className="input"
                type="number"
                step="0.001"
                value={formData.quantity}
                onChange={e => handleChange('quantity', e.target.value)}
                placeholder="优先使用数量"
              />
            </div>
            <div className="form-group">
              <label className="form-label">下单金额 (USDT)</label>
              <input
                className="input"
                type="number"
                step="0.01"
                value={formData.amount}
                onChange={e => handleChange('amount', e.target.value)}
                placeholder="数量为空时使用金额"
              />
            </div>
          </div>
        </div>

        <div className="card">
          <h3 className="mb-4">止盈止损配置</h3>
          <div className="grid-2">
            <div className="form-group">
              <label className="form-label">
                <input
                  type="checkbox"
                  checked={formData.take_profit_enabled}
                  onChange={e => handleChange('take_profit_enabled', e.target.checked)}
                />
                启用止盈
              </label>
              {formData.take_profit_enabled && (
                <div className="flex gap-2 mt-2">
                  <select
                    className="select"
                    style={{ width: 'auto' }}
                    value={formData.take_profit_type}
                    onChange={e => handleChange('take_profit_type', e.target.value)}
                  >
                    <option value="percentage">百分比</option>
                    <option value="price">价格</option>
                  </select>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    placeholder={formData.take_profit_type === 'percentage' ? '如: 5 表示5%' : '价格'}
                    value={formData.take_profit_value}
                    onChange={e => handleChange('take_profit_value', e.target.value)}
                  />
                </div>
              )}
            </div>
            <div className="form-group">
              <label className="form-label">
                <input
                  type="checkbox"
                  checked={formData.stop_loss_enabled}
                  onChange={e => handleChange('stop_loss_enabled', e.target.checked)}
                />
                启用止损
              </label>
              {formData.stop_loss_enabled && (
                <div className="flex gap-2 mt-2">
                  <select
                    className="select"
                    style={{ width: 'auto' }}
                    value={formData.stop_loss_type}
                    onChange={e => handleChange('stop_loss_type', e.target.value)}
                  >
                    <option value="percentage">百分比</option>
                    <option value="price">价格</option>
                  </select>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    placeholder={formData.stop_loss_type === 'percentage' ? '如: 2 表示2%' : '价格'}
                    value={formData.stop_loss_value}
                    onChange={e => handleChange('stop_loss_value', e.target.value)}
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex gap-2 mt-4">
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? '保存中...' : '保存'}
          </button>
          <button type="button" className="btn btn-outline" onClick={() => navigate('/')}>
            取消
          </button>
        </div>
      </form>
    </div>
  );
}

export default TaskForm;