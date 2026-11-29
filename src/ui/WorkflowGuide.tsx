import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';

const steps = [
  { icon: 'model', title: 'Open and place', text: 'Open an STL or 3MF. Select a model and use Place face (F) or Drop to plate (P).' },
  { icon: 'cut', title: 'Cut if needed', text: 'Use Global to split through the model. Use Local to enclose the seam of the piece you want to detach.' },
  { icon: 'support', title: 'Prepare supports', text: 'Open Support and choose a nozzle. Shift+click to select multiple models, then preview and review the contact counts before applying.' },
  { icon: 'download', title: 'Send to your slicer', text: 'Choose 3MF to keep each model and its support as editable parts of one object. With STL, load the matching files together as parts and retain their positions.' },
] as const;

/** The native popover handles focus, Escape and outside clicks without locking the editor. */
export function WorkflowGuide() {
  return <div className="workflow">
    <button type="button" className="workflow-toggle" popoverTarget="workflow-guide" aria-label="Workflow guide"
      {...hint('Open the print preparation and export guide.')}><Icon name="guide" size={17} /> <span>Guide</span></button>
    <section id="workflow-guide" className="workflow-guide" popover="auto" aria-labelledby="workflow-heading">
      <header>
        <h2 id="workflow-heading">Print prep workflow</h2>
        <button type="button" className="icon-button" popoverTarget="workflow-guide" popoverTargetAction="hide"
          aria-label="Close workflow guide"><Icon name="close" size={16} /></button>
      </header>
      <ol>
        {steps.map(({ icon, title, text }) => <li key={icon}>
          <span className="workflow-icon"><Icon name={icon} size={17} /></span>
          <div><h3>{title}</h3><p>{text}</p></div>
        </li>)}
      </ol>
      <p className="workflow-note">Review red support contacts and check the layer preview before printing.</p>
    </section>
  </div>;
}
