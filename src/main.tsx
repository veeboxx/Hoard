import React from 'react';
import ReactDOM from 'react-dom/client';
import { ClackApp } from './clack/Clack';
import { store } from './store';
import './styles.css';
import './themes.css';
import './stage.css';
import './clack/clack.css';
import './clack/heist.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
const render = () => root.render(<React.StrictMode><ClackApp /></React.StrictMode>);
render();
store.init().then(render);
