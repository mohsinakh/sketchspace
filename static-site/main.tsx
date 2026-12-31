import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '../app/globals.css';
import './fonts.css';

import { createRoot } from 'react-dom/client';
import Home from '../app/page';

createRoot(document.getElementById('root')!).render(<Home />);
