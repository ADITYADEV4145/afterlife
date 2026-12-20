import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope/wght.css';
import './site.css';
import { LandingStory } from './components/ui/landing-story';

createRoot(document.getElementById('root')!).render(<LandingStory />);
