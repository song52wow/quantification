import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { indicatorApi, taskApi } from '../services/api';

const createCondition = (indicator = 'RSI') => {
  const templates = {
    RSI: { indicator: 'RSI', operator: '>', value: 30, params: { period: 14 } },
    RSI_CROSS: { indicator: 'RSI_CROSS', operator: '=', value: 'golden_cross', params: { period: 14 } },
    EMA: { indicator: 'EMA', operator: '>', value: 0, params: { period: 20 } },
    PRICE_VS_EMA: { indicator: 'PRICE_VS_EMA', operator: '<', value: 0, params: { period: 20 } },
    MACD: { indicator: 'MACD', operator: '>', value: 0, params: { fast_period: 12, slow_period: 26, signal_period: 9 } },
    MACD_CROSS: { indicator: 'MACD_CROSS', operator: '=', value: 'golden_cross', params: {} },
    BB: { indicator: 'BB', operator: '=', value: 'position', params: { period: 20, multiplier: 2 } },
    VOLUME: { indicator: 'VOLUME', operator: '>', value: 0, params: {} },
    VOLUME_RATIO: { indicator: 'VOLUME_RATIO', operator: '>', value: 1.5, params: { lookback: 5 } },
    ATR: { indicator: 'ATR', operator: '>', value: 0, params: { period: 14 } },
    ATR_CONDITION: { indicator: 'ATR_CONDITION', operator: '<', value: 1.2, params: { period: 14, avgPeriod: 50 } },
    ADX: { indicator: 'ADX', operator: '>', value: 20, params: { period: 14, adxThreshold: 20, diThreshold: 25 } },
  };
  return templates[indicator] || templates.RSI;
};

const defaultForm = {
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
  tp_sl_mode: 'mode_a',
  strategy_config: {
    conditions: [createCondition('RSI')],
    logic: 'AND',
  },
  risk_config: {
    max_task_position_usdt: '',
    max_task_position_qty: '',
    max_single_order_usdt: '',
    max_symbol_exposure_usdt: '',
  },
  live_confirmed: false,
  max_daily_trades: '',
  limit_order_timeout_minutes: 30,
  cooldown_minutes: 5,
  max_slippage_bps: 100,
};

const parseNumber = (value) => {
  if (value === '' || value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseTaskPayload = (task) => {
  let strategyConfig = task.strategy_config;
  if (strategyConfig && typeof strategyConfig === 'string') {
    try {
      strategyConfig = JSON.parse(strategyConfig);
    } catch {
      strategyConfig = null;
    }
  }

  if (strategyConfig && strategyConfig.indicator && !strategyConfig.conditions) {
    const indicator = strategyConfig.indicator;
    const period = strategyConfig.period || 14;
    const threshold = strategyConfig.threshold || 30;
    if (indicator === 'RSI') {
      strategyConfig = { conditions: [{ indicator: 'RSI', operator: '>', value: threshold, params: { period } }], logic: 'AND' };
    } else if (indicator === 'EMA') {
      strategyConfig = { conditions: [{ indicator: 'PRICE_VS_EMA', operator: '<', value: 0, params: { period } }], logic: 'AND' };
    } else if (indicator === 'MACD') {
      strategyConfig = { conditions: [{ indicator: 'MACD_CROSS', operator: '=', value: task.side === 'sell' ? 'cross_below' : 'golden_cross', params: {} }], logic: 'AND' };
    } else {
      strategyConfig = { conditions: [{ indicator, operator: '>', value: threshold, params: { period } }], logic: 'AND' };
    }
  }

  let riskConfig = task.risk_config || {};
  if (riskConfig && typeof riskConfig === 'string') {
    try {
      riskConfig = JSON.parse(riskConfig);
    } catch {
      riskConfig = {};
    }
  }

  return {
    ...defaultForm,
    ...task,
    strategy_config: strategyConfig || defaultForm.strategy_config,
    risk_config: {
      max_task_position_usdt: riskConfig.max_task_position_usdt ?? '',
      max_task_position_qty: riskConfig.max_task_position_qty ?? '',
      max_single_order_usdt: riskConfig.max_single_order_usdt ?? '',
      max_symbol_exposure_usdt: riskConfig.max_symbol_exposure_usdt ?? '',
    },
    live_confirmed: Boolean(task.live_confirmed),
    max_daily_trades: task.max_daily_trades ?? '',
    limit_order_timeout_minutes: task.limit_order_timeout_minutes ?? 30,
    cooldown_minutes: task.cooldown_minutes ?? 5,
    max_slippage_bps: task.max_slippage_bps ?? 100,
    take_profit_enabled: Boolean(task.take_profit_enabled),
    stop_loss_enabled: Boolean(task.stop_loss_enabled),
    price_value: task.price_value ?? '',
    quantity: task.quantity ?? '',
    amount: task.amount ?? '',
    take_profit_value: task.take_profit_value ?? '',
    stop_loss_value: task.stop_loss_value ?? '',
  };
};

function TaskForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = Boolean(id);

  const [loading, setLoading] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [symbols, setSymbols] = useState([]);
  const [intervals, setIntervals] = useState([]);
  const [indicators, setIndicators] = useState([]);
  const [feedback, setFeedback] = useState(null);
  const [formData, setFormData] = useState(defaultForm);

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const [symRes, intRes, indRes] = await Promise.all([
          indicatorApi.getSymbols(),
          indicatorApi.getSupportedIntervals(),
          indicatorApi.getSupportedIndicators(),
        ]);
        setSymbols(symRes.data.data || []);
        setIntervals(intRes.data.data || []);
        setIndicators(indRes.data.data || []);

        if (isEdit) {
          const response = await taskApi.getById(id);
          setFormData(parseTaskPayload(response.data.data));
        }
      } catch (error) {
        setFeedback({ type: 'error', message: error.response?.data?.error || '初始化表单失败' });
        if (isEdit) {
          navigate('/');
        }
      } finally {
        setBootstrapping(false);
      }
    };

    bootstrap();
  }, [id]);

  const handleChange = (field, value) => {
    setFormData((current) => ({ ...current, [field]: value }));
  };

  const handleStrategyChange = (field, value) => {
    setFormData((current) => ({
      ...current,
      strategy_config: { ...current.strategy_config, [field]: value },
    }));
  };

  const handleRiskChange = (field, value) => {
    setFormData((current) => ({
      ...current,
      risk_config: { ...current.risk_config, [field]: value },
    }));
  };

  const handleConditionChange = (index, field, value) => {
    setFormData((current) => {
      const conditions = [...current.strategy_config.conditions];
      conditions[index] = field === 'indicator'
        ? createCondition(value)
        : { ...conditions[index], [field]: value };

      return {
        ...current,
        strategy_config: { ...current.strategy_config, conditions },
      };
    });
  };

  const handleConditionParamChange = (index, paramKey, value) => {
    setFormData((current) => {
      const conditions = [...current.strategy_config.conditions];
      conditions[index] = {
        ...conditions[index],
        params: { ...conditions[index].params, [paramKey]: parseFloat(value) },
      };

      return {
        ...current,
        strategy_config: { ...current.strategy_config, conditions },
      };
    });
  };

  const addCondition = () => {
    setFormData((current) => ({
      ...current,
      strategy_config: {
        ...current.strategy_config,
        conditions: [...current.strategy_config.conditions, createCondition('RSI')],
      },
    }));
  };

  const removeCondition = (index) => {
    setFormData((current) => ({
      ...current,
      strategy_config: {
        ...current.strategy_config,
        conditions: current.strategy_config.conditions.filter((_, currentIndex) => currentIndex !== index),
      },
    }));
  };

  const getIndicatorConfig = (indicatorName) => indicators.find((indicator) => indicator.name === indicatorName) || {};

  const getOperators = () => ([
    { value: '>', label: '大于' },
    { value: '<', label: '小于' },
    { value: '>=', label: '大于等于' },
    { value: '<=', label: '小于等于' },
    { value: '=', label: '等于' },
  ]);

  const getValueOptions = (indicatorName) => {
    if (indicatorName === 'RSI_CROSS' || indicatorName === 'MACD_CROSS') {
      return [
        { value: 'golden_cross', label: '上穿/金叉' },
        { value: 'cross_below', label: '下穿/死叉' },
      ];
    }
    if (indicatorName === 'BB') {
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

  const isSelectionType = (indicatorName) => getIndicatorConfig(indicatorName).operator === 'selection';

  const validate = () => {
    const errors = [];
    const symbol = formData.symbol.trim();
    const hasQuantity = parseNumber(formData.quantity) > 0;
    const hasAmount = parseNumber(formData.amount) > 0;
    const limitPrice = parseNumber(formData.price_value);

    if (!formData.name.trim()) errors.push('任务名称不能为空');
    if (!symbol) errors.push('交易对不能为空');
    if (!formData.interval) errors.push('K 线周期不能为空');
    if (!formData.side) errors.push('交易方向不能为空');
    if (!hasQuantity && !hasAmount) errors.push('请至少填写下单数量或下单金额其中之一');
    if (hasQuantity && hasAmount) errors.push('数量和金额请选择一种主下单方式，避免歧义');
    if (formData.order_type === 'limit' && !(limitPrice > 0)) errors.push('限价单必须填写有效价格');
    if (formData.take_profit_enabled && !(parseNumber(formData.take_profit_value) > 0)) errors.push('启用止盈时必须填写有效止盈值');
    if (formData.stop_loss_enabled && !(parseNumber(formData.stop_loss_value) > 0)) errors.push('启用止损时必须填写有效止损值');
    if (!formData.strategy_config.conditions.length) errors.push('至少需要一个策略条件');
    if (parseNumber(formData.risk_config.max_task_position_usdt) != null && !(parseNumber(formData.risk_config.max_task_position_usdt) > 0)) {
      errors.push('任务仓位上限必须大于 0');
    }
    if (parseNumber(formData.risk_config.max_task_position_qty) != null && !(parseNumber(formData.risk_config.max_task_position_qty) > 0)) {
      errors.push('任务数量上限必须大于 0');
    }
    if (parseNumber(formData.max_daily_trades) != null && parseNumber(formData.max_daily_trades) < 0) errors.push('单任务日交易次数不能小于 0');
    if (!(parseNumber(formData.limit_order_timeout_minutes) > 0)) errors.push('限价单超时时间必须大于 0');
    if (!(parseNumber(formData.cooldown_minutes) >= 0)) errors.push('冷却时间不能小于 0');
    if (!(parseNumber(formData.max_slippage_bps) >= 0)) errors.push('最大滑点不能小于 0');

    return errors;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const errors = validate();
    if (errors.length > 0) {
      setFeedback({ type: 'error', message: errors[0] });
      return;
    }

    setLoading(true);
    setFeedback(null);

    try {
      const payload = {
        ...formData,
        symbol: formData.symbol.trim().toUpperCase(),
        price_value: formData.order_type === 'limit' ? parseNumber(formData.price_value) : null,
        quantity: parseNumber(formData.quantity),
        amount: parseNumber(formData.amount),
        take_profit_value: formData.take_profit_enabled ? parseNumber(formData.take_profit_value) : null,
        stop_loss_value: formData.stop_loss_enabled ? parseNumber(formData.stop_loss_value) : null,
        risk_config: {
          max_task_position_usdt: parseNumber(formData.risk_config.max_task_position_usdt),
          max_task_position_qty: parseNumber(formData.risk_config.max_task_position_qty),
          max_single_order_usdt: parseNumber(formData.risk_config.max_single_order_usdt),
          max_symbol_exposure_usdt: parseNumber(formData.risk_config.max_symbol_exposure_usdt),
        },
        live_confirmed: Boolean(formData.live_confirmed),
        max_daily_trades: parseNumber(formData.max_daily_trades) || 0,
        limit_order_timeout_minutes: parseNumber(formData.limit_order_timeout_minutes) || 30,
        cooldown_minutes: parseNumber(formData.cooldown_minutes) || 0,
        max_slippage_bps: parseNumber(formData.max_slippage_bps) || 0,
      };

      if (!payload.risk_config.max_task_position_usdt && !payload.risk_config.max_task_position_qty && !payload.risk_config.max_single_order_usdt && !payload.risk_config.max_symbol_exposure_usdt) {
        payload.risk_config = null;
      }

      if (isEdit) {
        await taskApi.update(id, payload);
      } else {
        await taskApi.create(payload);
      }

      navigate('/');
    } catch (error) {
      setFeedback({ type: 'error', message: error.response?.data?.error || '保存失败' });
    } finally {
      setLoading(false);
    }
  };

  const renderConditionRow = (condition, index) => {
    const indicatorConfig = getIndicatorConfig(condition.indicator);
    const valueOptions = getValueOptions(condition.indicator);
    const selectionType = isSelectionType(condition.indicator);

    return (
      <div key={`${condition.indicator}-${index}`} className="condition-card">
        <div className="condition-header">
          <strong>条件 {index + 1}</strong>
          {formData.strategy_config.conditions.length > 1 && (
            <button type="button" className="btn btn-danger btn-sm" onClick={() => removeCondition(index)}>删除</button>
          )}
        </div>
        <div className="grid-4 responsive-grid">
          <div className="form-group">
            <label className="form-label">指标</label>
            <select className="select" value={condition.indicator} onChange={(event) => handleConditionChange(index, 'indicator', event.target.value)}>
              {indicators.map((indicator) => (
                <option key={indicator.name} value={indicator.name}>{indicator.label || indicator.name}</option>
              ))}
            </select>
          </div>

          {!selectionType && (
            <div className="form-group">
              <label className="form-label">比较</label>
              <select className="select" value={condition.operator} onChange={(event) => handleConditionChange(index, 'operator', event.target.value)}>
                {getOperators().map((operator) => (
                  <option key={operator.value} value={operator.value}>{operator.label}</option>
                ))}
              </select>
            </div>
          )}

          <div className="form-group">
            <label className="form-label">{selectionType ? '选项' : '值'}</label>
            {selectionType ? (
              <select className="select" value={condition.value} onChange={(event) => handleConditionChange(index, 'value', event.target.value)}>
                {valueOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                type="number"
                step="0.01"
                value={condition.value}
                onChange={(event) => handleConditionChange(index, 'value', parseFloat(event.target.value))}
              />
            )}
          </div>

          {(indicatorConfig.params || []).map((param) => (
            <div className="form-group" key={param.key}>
              <label className="form-label">{param.label}</label>
              <input
                className="input"
                type="number"
                step="0.1"
                value={condition.params?.[param.key] ?? param.default}
                onChange={(event) => handleConditionParamChange(index, param.key, event.target.value)}
              />
            </div>
          ))}
        </div>
      </div>
    );
  };

  if (bootstrapping) return <div className="loading">加载中...</div>;

  return (
    <div className="page-stack">
      <div className="header">
        <div className="page-title-row">
          <Link to="/">
            <button className="btn btn-outline">返回列表</button>
          </Link>
          <div>
            <h2>{isEdit ? '编辑任务' : '创建任务'}</h2>
            <p className="section-subtitle">已适配自定义交易对和后端新增的 `risk_config`。</p>
          </div>
        </div>
      </div>

      {feedback && <div className={`inline-feedback inline-feedback-${feedback.type}`}>{feedback.message}</div>}

      <form onSubmit={handleSubmit} className="page-stack">
        <div className="card">
          <h3 className="mb-4">基础配置</h3>
          <div className="grid-2 responsive-grid">
            <div className="form-group">
              <label className="form-label">任务名称 *</label>
              <input className="input" value={formData.name} onChange={(event) => handleChange('name', event.target.value)} placeholder="请输入任务名称" required />
            </div>
            <div className="form-group">
              <label className="form-label">交易对 *</label>
              <input
                className="input"
                list="symbol-options"
                value={formData.symbol}
                onChange={(event) => handleChange('symbol', event.target.value)}
                placeholder="例如 BTC-USDT"
                required
              />
              <datalist id="symbol-options">
                {symbols.map((symbol) => <option key={symbol} value={symbol} />)}
              </datalist>
              <div className="form-help">可以直接输入任意 OKX 现货交易对，不再限制于预设列表。</div>
            </div>
            <div className="form-group">
              <label className="form-label">K 线周期 *</label>
              <select className="select" value={formData.interval} onChange={(event) => handleChange('interval', event.target.value)}>
                {intervals.map((interval) => (
                  <option key={interval.value || interval} value={interval.value || interval}>{interval.label || interval}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">交易方向 *</label>
              <select className="select" value={formData.side} onChange={(event) => handleChange('side', event.target.value)}>
                <option value="buy">买入</option>
                <option value="sell">卖出</option>
              </select>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="section-header">
            <h3>策略配置</h3>
            <select className="select compact-select" value={formData.strategy_config.logic} onChange={(event) => handleStrategyChange('logic', event.target.value)}>
              <option value="AND">AND (全部满足)</option>
              <option value="OR">OR (任一满足)</option>
            </select>
          </div>
          <div className="stack-sm">
            {formData.strategy_config.conditions.map((condition, index) => renderConditionRow(condition, index))}
          </div>
          <button type="button" className="btn btn-outline mt-4" onClick={addCondition}>+ 添加条件</button>
          <div className="helper-panel mt-4">
            <strong>提示</strong>
            <p>当前后端只支持扁平 AND/OR 组合，不支持嵌套逻辑和独立卖出信号。</p>
          </div>
        </div>

        <div className="card">
          <h3 className="mb-4">交易配置</h3>
          <div className="grid-2 responsive-grid">
            <div className="form-group">
              <label className="form-label">订单类型</label>
              <select className="select" value={formData.order_type} onChange={(event) => handleChange('order_type', event.target.value)}>
                <option value="limit">限价单</option>
                <option value="market">市价单</option>
              </select>
            </div>
            {formData.order_type === 'limit' && (
              <>
                <div className="form-group">
                  <label className="form-label">价格类型</label>
                  <select className="select" value={formData.price_type} onChange={(event) => handleChange('price_type', event.target.value)}>
                    <option value="fixed">固定价格</option>
                    <option value="percentage">相对现价</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{formData.price_type === 'fixed' ? '委托价格' : '相对现价百分比'}</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    value={formData.price_value}
                    onChange={(event) => handleChange('price_value', event.target.value)}
                    placeholder={formData.price_type === 'fixed' ? '请输入价格' : '如 0.5 表示低于现价 0.5%'}
                  />
                </div>
              </>
            )}
            <div className="form-group">
              <label className="form-label">下单数量</label>
              <input className="input" type="number" step="0.000001" value={formData.quantity} onChange={(event) => handleChange('quantity', event.target.value)} placeholder="填写后按数量下单" />
            </div>
            <div className="form-group">
              <label className="form-label">下单金额 (USDT)</label>
              <input className="input" type="number" step="0.01" value={formData.amount} onChange={(event) => handleChange('amount', event.target.value)} placeholder="填写后按金额下单" />
            </div>
          </div>
          <div className="form-help">为了避免前端和后端对主下单方式理解不一致，数量和金额请只保留一种。</div>
        </div>

        <div className="card">
          <h3 className="mb-4">止盈止损</h3>
          <div className="grid-2 responsive-grid">
            <div className="form-group">
              <label className="form-label">
                <input type="checkbox" checked={formData.take_profit_enabled} onChange={(event) => handleChange('take_profit_enabled', event.target.checked)} />
                启用止盈
              </label>
              {formData.take_profit_enabled && (
                <div className="inline-form mt-2">
                  <select className="select compact-select" value={formData.take_profit_type} onChange={(event) => handleChange('take_profit_type', event.target.value)}>
                    <option value="percentage">百分比</option>
                    <option value="price">价格</option>
                  </select>
                  <input className="input" type="number" step="0.01" value={formData.take_profit_value} onChange={(event) => handleChange('take_profit_value', event.target.value)} />
                </div>
              )}
            </div>
            <div className="form-group">
              <label className="form-label">
                <input type="checkbox" checked={formData.stop_loss_enabled} onChange={(event) => handleChange('stop_loss_enabled', event.target.checked)} />
                启用止损
              </label>
              {formData.stop_loss_enabled && (
                <div className="inline-form mt-2">
                  <select className="select compact-select" value={formData.stop_loss_type} onChange={(event) => handleChange('stop_loss_type', event.target.value)}>
                    <option value="percentage">百分比</option>
                    <option value="price">价格</option>
                  </select>
                  <input className="input" type="number" step="0.01" value={formData.stop_loss_value} onChange={(event) => handleChange('stop_loss_value', event.target.value)} />
                </div>
              )}
            </div>
          </div>
          <div className="form-group mt-4">
            <label className="form-label">TP/SL 模式</label>
            <select className="select" value={formData.tp_sl_mode} onChange={(event) => handleChange('tp_sl_mode', event.target.value)}>
              <option value="mode_a">模式 A：0.2% 止损 + 2 倍 ATR 动态止盈</option>
              <option value="mode_b">模式 B：0.3% 止损 + 3 倍 ATR 动态止盈</option>
            </select>
          </div>
        </div>

        <div className="card">
          <h3 className="mb-4">任务风控</h3>
          <div className="grid-2 responsive-grid">
            <div className="form-group">
              <label className="form-label">单笔最大下单金额 (USDT)</label>
              <input
                className="input"
                type="number"
                step="0.01"
                value={formData.risk_config.max_single_order_usdt}
                onChange={(event) => handleRiskChange('max_single_order_usdt', event.target.value)}
                placeholder="例如 200"
              />
            </div>
            <div className="form-group">
              <label className="form-label">单任务最大持仓 (USDT)</label>
              <input
                className="input"
                type="number"
                step="0.01"
                value={formData.risk_config.max_task_position_usdt}
                onChange={(event) => handleRiskChange('max_task_position_usdt', event.target.value)}
                placeholder="例如 1000"
              />
              <div className="form-help">后端已修复该项，超过后会直接拒绝新开仓。</div>
            </div>
            <div className="form-group">
              <label className="form-label">单任务最大持仓数量</label>
              <input
                className="input"
                type="number"
                step="0.000001"
                value={formData.risk_config.max_task_position_qty}
                onChange={(event) => handleRiskChange('max_task_position_qty', event.target.value)}
                placeholder="可选"
              />
              <div className="form-help">预留给任务层数量控制；后端当前核心风控以 USDT 仓位上限为主。</div>
            </div>
            <div className="form-group">
              <label className="form-label">单交易对最大敞口 (USDT)</label>
              <input
                className="input"
                type="number"
                step="0.01"
                value={formData.risk_config.max_symbol_exposure_usdt}
                onChange={(event) => handleRiskChange('max_symbol_exposure_usdt', event.target.value)}
                placeholder="例如 1000"
              />
            </div>
            <div className="form-group">
              <label className="form-label">单任务每日最大交易次数</label>
              <input className="input" type="number" min="0" value={formData.max_daily_trades} onChange={(event) => handleChange('max_daily_trades', event.target.value)} placeholder="0 表示不限制" />
            </div>
            <div className="form-group">
              <label className="form-label">限价单超时 (分钟)</label>
              <input className="input" type="number" min="1" value={formData.limit_order_timeout_minutes} onChange={(event) => handleChange('limit_order_timeout_minutes', event.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">交易对冷却 (分钟)</label>
              <input className="input" type="number" min="0" value={formData.cooldown_minutes} onChange={(event) => handleChange('cooldown_minutes', event.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">最大允许滑点 (bps)</label>
              <input className="input" type="number" min="0" value={formData.max_slippage_bps} onChange={(event) => handleChange('max_slippage_bps', event.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label live-confirmation">
                <input
                  type="checkbox"
                  checked={formData.live_confirmed}
                  onChange={(event) => handleChange('live_confirmed', event.target.checked)}
                />
                我确认该任务允许进入真实资金交易
              </label>
              <div className="form-help">未勾选时后端会拒绝启动任务，这是实盘无人值守的最后一道人为确认。</div>
            </div>
          </div>
        </div>

        <div className="action-group">
          <button type="submit" className="btn btn-primary" disabled={loading}>{loading ? '保存中...' : '保存'}</button>
          <button type="button" className="btn btn-outline" onClick={() => navigate('/')}>取消</button>
        </div>
      </form>
    </div>
  );
}

export default TaskForm;
