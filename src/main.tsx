import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { store } from './store';
import './styles.css';
import './themes.css';
import './stage.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
const render = () => root.render(<React.StrictMode><App /></React.StrictMode>);
render();
store.init().then(render);
