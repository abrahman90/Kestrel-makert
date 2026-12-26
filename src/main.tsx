import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {installGlobalErrorHandlers} from './utils/errorTracker';

installGlobalErrorHandlers();
createRoot(document.getElementById('root')!).render(<App />);
