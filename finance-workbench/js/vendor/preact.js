// 单一入口：页面和组件一律从这里取 Preact、Hooks 和 html 模板函数。
import { h, render, createContext, Component, Fragment, createRef, cloneElement, toChildArray } from './preact.module.js';
import {
  useState, useReducer, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useContext, useErrorBoundary, useId,
} from './hooks.module.js';
import htm from './htm.module.js';

const html = htm.bind(h);

/** 属性没变就不重绘（与 preact/compat 的 memo 同义，只做浅比较） */
function memo(render) {
  return class Memo extends Component {
    shouldComponentUpdate(next) {
      for (const k in next) if (next[k] !== this.props[k]) return true;
      for (const k in this.props) if (!(k in next)) return true;
      return false;
    }
    render(props) { return h(render, props); }
  };
}

export {
  html, h, render, createContext, Component, Fragment, createRef, cloneElement, toChildArray, memo,
  useState, useReducer, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useContext, useErrorBoundary, useId,
};
