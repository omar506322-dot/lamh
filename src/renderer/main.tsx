import { createRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-sans-arabic/400.css'
import '@fontsource/ibm-plex-sans-arabic/500.css'
import '@fontsource/ibm-plex-sans-arabic/600.css'
import '@fontsource-variable/inter/index.css'
import './styles.css'
import { SettingsPanel } from './components/SettingsPanel'
import { connect } from './store'

await connect()
createRoot(document.getElementById('root')!).render(<SettingsPanel />)
