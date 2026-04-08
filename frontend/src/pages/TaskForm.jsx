import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { taskApi, indicatorApi } from '../services/api';

// 默认条件模板
const createCondition = (indicator = 'RSI') => {
  const templates = {
    RSI: { indicator: 'RSI', operator: '>', value: 30, params: { period: 14 } },
    RSI_CROSS: { indicator: 'RSI_CROSS', operator: '=', value: 'golden_cross', params: { period: 14 } },
    EMA: { indicator: 'EMA', operator: '>', value: 0, params: { period: 20 } },
    PRICE_VS_EMA: { indicator: 'PRICE_VS_EMA', operator: '<', value: 0, params: { period: 20 } },
    MACD: { indicator: 'MACD', operator: '>', value: 0, params: { fast_period: 12, slow_period: 26, signal_period: 9 } },
    MACD_CROSS: { indicator: 'MACD_CROSS', operator: '=', value: 'golden_cross', params: {} },
    BB: { indicator: 'BB', operator: '=', value: 'position', params: { period: 20, multiplier: 2.0 } },
    VOLUME: { indicator: 'VOLUME', operator: '>', value: 0, params: {} },
    VOLUME_RATIO: { indicator: 'VOLUME_RATIO', operator: '>', value: 1.5, params: { lookback: 5 } },
    ATR: { indicator: 'ATR', operator: '>', value: 0, params: { period: 14 } },
    ATR_CONDITION: { indicator: 'ATR_CONDITION', operator: '<', value: 1.2, params: { period: 14, avgPeriod: 50 } },
    ADX: { indicator: 'ADX', operator: '>', value: 20, params: { period: 14, adxThreshold: 20, diThreshold: 25 } },
  };
  return templates[indicator] || templates.RSI;
};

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
    tp_sl_mode: 'mode_a', // 新增：止盈止损模式
    strategy_config: {
      conditions: [createCondition('RSI')],
      logic: 'AND',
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

      let strategyConfig = task.strategy_config;
      if (strategyConfig && typeof strategyConfig === 'string') {
        try {
          strategyConfig = JSON.parse(strategyConfig);
        } catch (e) {
          strategyConfig = null;
        }
      }

      // 兼容旧格式 - 正确转换各种指标类型
      if (strategyConfig && strategyConfig.indicator && !strategyConfig.conditions) {
        const indicator = strategyConfig.indicator;
        const period = strategyConfig.period || 14;
        const threshold = strategyConfig.threshold || 30;

        if (indicator === 'RSI') {
          // RSI 保持原样，使用数值比较
          strategyConfig = {
            conditions: [{
              indicator: 'RSI',
              operator: '>',
              value: threshold,
              params: { period }
            }],
            logic: 'AND',
          };
        } else if (indicator === 'EMA') {
          // EMA 转换为价格对比 EMA
          strategyConfig = {
            conditions: [{
              indicator: 'PRICE_VS_EMA',
              operator: '<',
              value: 0,
              params: { period }
            }],
            logic: 'AND',
          };
        } else if (indicator === 'MACD') {
          // MACD 转换为金叉/死叉（根据 task.side 决定触发方向）
          const crossType = task.side === 'sell' ? 'cross_below' : 'golden_cross';
          strategyConfig = {
            conditions: [{
              indicator: 'MACD_CROSS',
              operator: '=',
              value: crossType,
              params: {}
            }],
            logic: 'AND',
          };
        } else {
          // 其他指标默认转换
          strategyConfig = {
            conditions: [{
              indicator,
              operator: '>',
              value: threshold,
              params: { period }
            }],
            logic: 'AND',
          };
        }
      }

      setFormData({
        ...task,
        strategy_config: strategyConfig || { conditions: [createCondition('RSI')], logic: 'AND' },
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

  const handleConditionChange = (index, field, value) => {
    setFormData(prev => {
      const conditions = [...prev.strategy_config.conditions];
      if (field === 'indicator') {
        // 切换指标时使用新指标的默认值，不保留旧值
        conditions[index] = createCondition(value);
      } else {
        conditions[index] = { ...conditions[index], [field]: value };
      }
      return {
        ...prev,
        strategy_config: { ...prev.strategy_config, conditions },
      };
    });
  };

  const handleConditionParamChange = (index, paramKey, value) => {
    setFormData(prev => {
      const conditions = [...prev.strategy_config.conditions];
      const params = { ...conditions[index].params, [paramKey]: parseFloat(value) };
      conditions[index] = { ...conditions[index], params };
      return {
        ...prev,
        strategy_config: { ...prev.strategy_config, conditions },
      };
    });
  };

  const addCondition = () => {
    setFormData(prev => ({
      ...prev,
      strategy_config: {
        ...prev.strategy_config,
        conditions: [...prev.strategy_config.conditions, createCondition('RSI')],
      },
    }));
  };

  const removeCondition = (index) => {
    setFormData(prev => {
      const conditions = prev.strategy_config.conditions.filter((_, i) => i !== index);
      return {
        ...prev,
        strategy_config: { ...prev.strategy_config, conditions },
      };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      const hasQuantity = formData.quantity && parseFloat(formData.quantity) > 0;
      const hasAmount = formData.amount && parseFloat(formData.amount) > 0;

      if (!hasQuantity && !hasAmount) {
        alert('请至少填写"下单数量"或"下单金额"其中之一');
        setLoading(false);
        return;
      }

      const data = {
        ...formData,
        price_value: formData.price_value ? parseFloat(formData.price_value) : null,
        quantity: hasQuantity ? parseFloat(formData.quantity) : null,
        amount: hasAmount ? parseFloat(formData.amount) : null,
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

  // 获取指标配置
  const getIndicatorConfig = (indicatorName) => {
    return indicators.find(i => i.name === indicatorName) || {};
  };

  // 获取比较操作符选项（仅用于 comparison 类型）
  const getOperators = (indicatorName) => {
    return [
      { value: '>', label: '大于' },
      { value: '<', label: '小于' },
      { value: '>=', label: '大于等于' },
      { value: '<=', label: '小于等于' },
    ];
  };

  // 获取值选项（用于 selection 类型指标）
  const getValueOptions = (indicatorName) => {
    const indicator = getIndicatorConfig(indicatorName);
    if (indicator.name === 'RSI_CROSS' || indicator.name === 'MACD_CROSS') {
      return [
        { value: 'golden_cross', label: '上穿/金叉' },
        { value: 'cross_below', label: '下穿/死叉' },
      ];
    }
    if (indicator.name === 'BB') {
      return [
        { value: 'upper', label: '上轨' },
        { value: 'lower', label: '下轨' },
        { value: 'middle', label: '中轨' },
        { value: 'position', label: '价格位置(0-1)' },
        { value: 'width', label: '带宽(%)' },
      ];
    }
    return [];
  };

  // 判断指标是否为 selection 类型
  const isSelectionType = (indicatorName) => {
    const indicator = getIndicatorConfig(indicatorName);
    return indicator.operator === 'selection';
  };

  // 渲染条件行
  const renderConditionRow = (condition, index) => {
    const indicatorConfig = getIndicatorConfig(condition.indicator);
    const operators = getOperators(condition.indicator);
    const valueOptions = getValueOptions(condition.indicator);
    const isSelection = isSelectionType(condition.indicator);

    return (
      <div key={index} className="condition-row mb-4 p-3" style={{ background: '#f9fafb', borderRadius: 8 }}>
        <div className="flex gap-2 mb-2" style={{ alignItems: 'center' }}>
          <span style={{ fontSize: 14, fontWeight: 500 }}>条件 {index + 1}</span>
          {formData.strategy_config.conditions.length > 1 && (
            <button type="button" className="btn btn-danger btn-sm" onClick={() => removeCondition(index)}>
              删除
            </button>
          )}
        </div>

        <div className="grid-4">
          <div className="form-group">
            <label className="form-label">指标</label>
            <select
              className="select"
              value={condition.indicator}
              onChange={e => handleConditionChange(index, 'indicator', e.target.value)}
            >
              {indicators.map(i => (
                <option key={i.name} value={i.name}>{i.label || i.name}</option>
              ))}
            </select>
          </div>

          {/* selection 类型指标不显示操作符选择 */}
          {!isSelection && (
            <div className="form-group">
              <label className="form-label">比较</label>
              <select
                className="select"
                value={condition.operator}
                onChange={e => handleConditionChange(index, 'operator', e.target.value)}
              >
                {operators.map(op => (
                  <option key={op.value} value={op.value}>{op.label}</option>
                ))}
              </select>
            </div>
          )}

          {/* selection 类型使用下拉选择值，comparison 类型使用数字输入 */}
          <div className="form-group">
            <label className="form-label">{isSelection ? '选项' : '值'}</label>
            {isSelection ? (
              <select
                className="select"
                value={condition.value}
                onChange={e => handleConditionChange(index, 'value', e.target.value)}
              >
                {valueOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                type="number"
                step="0.01"
                value={condition.value}
                onChange={e => handleConditionChange(index, 'value', parseFloat(e.target.value))}
              />
            )}
          </div>

          {/* 动态参数输入 */}
          {(indicatorConfig.params || []).map(param => (
            <div className="form-group" key={param.key}>
              <label className="form-label">{param.label}</label>
              <input
                className="input"
                type="number"
                step="0.1"
                value={condition.params?.[param.key] ?? param.default}
                onChange={e => handleConditionParamChange(index, param.key, e.target.value)}
              />
            </div>
          ))}
        </div>
      </div>
    );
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
          <div className="flex flex-between mb-4">
            <h3>策略配置</h3>
            <div className="flex gap-2">
              <select
                className="select"
                style={{ width: 'auto' }}
                value={formData.strategy_config.logic}
                onChange={e => handleStrategyChange('logic', e.target.value)}
              >
                <option value="AND">AND (全部满足)</option>
                <option value="OR">OR (任一满足)</option>
              </select>
            </div>
          </div>

          {formData.strategy_config.conditions.map((condition, index) => renderConditionRow(condition, index))}

          <button type="button" className="btn btn-outline" onClick={addCondition}>
            + 添加条件
          </button>

          <div className="mt-4 p-3" style={{ background: '#f0f9ff', borderRadius: 8, fontSize: 13 }}>
            <strong style={{ color: '#0369a1' }}>提示：</strong>
            <ul style={{ margin: '8px 0 0 16px', color: '#075985' }}>
              <li>RSI_CROSS：周期14，上穿30/下穿70确认</li>
              <li>BB 布林带：周期20，标准差2.0，支持位置(0-1)</li>
              <li>VOLUME_RATIO：前5根均量×倍数</li>
              <li>ATR_CONDITION：当前ATR &lt; 过去N根ATR均量×倍数</li>
              <li>ADX：ADX &gt; 阈值 且 +DI &gt; DI阈值</li>
            </ul>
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

          {/* 止盈止损模式选择 */}
          <div className="card mt-4">
            <h3 className="mb-4">止盈止损模式</h3>
            <div className="form-group">
              <select
                className="select"
                value={formData.tp_sl_mode}
                onChange={e => handleChange('tp_sl_mode', e.target.value)}
              >
                <option value="mode_a">模式A：0.2%止损 + 2倍ATR动态止盈</option>
                <option value="mode_b">模式B：0.3%止损 + 3倍ATR动态止盈</option>
              </select>
              <div className="form-help mt-2">
                选择止盈止损策略。动态止盈会随价格向有利方向移动。
              </div>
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