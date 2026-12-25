// 单一入口：页面和组件一律从这里取 Preact、Hooks 和 html 模板函数。
import { h, render, createContext, Component, Fragment, createRef, cloneElement, toChildArray } from './preact.module.js';
import {
  useState, useReducer, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useContext, useErrorBoundary, useId,
} from './hooks.module.js';
import htm from './htm.module.js';

const html = htm.bind(h);

export {
  html, h, render, createContext, Component, Fragment, createRef, cloneElement, toChildArray,
  useState, useReducer, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useContext, useErrorBoundary, useId,
};
