'use client';

// 组件级错误边界：包住容易因脏数据崩溃的子树（如历史列表渲染），
// 让"某一块崩了只坏那一块"——其余控制台/对话照常用，而不是整页白屏。
// React 错误边界必须是 class 组件（没有 hook 等价物）。

import { Component, type ReactNode } from 'react';

interface Props { children: ReactNode; label?: string; fallback?: ReactNode }
interface State { failed: boolean }

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[ErrorBoundary${this.props.label ? ':' + this.props.label : ''}]`, error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback) return this.props.fallback;
    return (
      <div style={{ padding: 16, fontSize: 13, color: '#b9b9c2', textAlign: 'center' }}>
        这一块加载出错了
        <button
          onClick={() => this.setState({ failed: false })}
          style={{ marginLeft: 8, padding: '3px 10px', borderRadius: 6, border: '1px solid #3a3a44', background: 'transparent', color: '#e6e6ea', cursor: 'pointer' }}
        >
          重试
        </button>
      </div>
    );
  }
}
