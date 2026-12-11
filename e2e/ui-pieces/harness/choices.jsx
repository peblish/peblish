// The harness page for choice controls (e2e/ui-pieces/kept-choices.spec.ts): one form with every
// kind of checkbox, radio, switch and select the app renders on the server, some left to
// themselves, some held by this page, some read-only, each with a line that shows what this page
// last heard.
import { useEffect, useState } from 'react';
import { Button } from '../../../packages/ui/src/components/button.tsx';
import { CheckboxGroup } from '../../../packages/ui/src/components/checkbox-group.tsx';
import { Checkbox } from '../../../packages/ui/src/components/checkbox.tsx';
import { Checkbox as MuxCheckbox } from '../../../packages/ui/src/components/mux-checkbox.tsx';
import { RadioField } from '../../../packages/ui/src/components/radio-field.tsx';
import { RadioGroup } from '../../../packages/ui/src/components/radio-group.tsx';
import { Select } from '../../../packages/ui/src/components/select.tsx';
import { SwitchField } from '../../../packages/ui/src/components/switch-field.tsx';
import { Switch } from '../../../packages/ui/src/components/switch.tsx';
import { useHydrated } from '../../../packages/ui/src/composer/use-hydrated.ts';
import { LocaleProvider } from '../../../packages/ui/src/locale.tsx';

function Radio({ value, children }) {
  return (
    <RadioField.Root value={value}>
      <RadioField.Button>
        <RadioField.Indicator>
          <RadioField.Dot />
        </RadioField.Indicator>
        {children}
      </RadioField.Button>
    </RadioField.Root>
  );
}

export function Choices() {
  const [led, setLed] = useState(false);
  const [heard, setHeard] = useState(0);
  const [steer, setSteer] = useState('left');
  const [size, setSize] = useState('m');
  const [tone, setTone] = useState('calm');
  const [flip, setFlip] = useState(true);
  const [locked, setLocked] = useState(0);
  const [boxHeard, setBoxHeard] = useState(0);
  const [late, setLate] = useState(false);
  const [lateHeard, setLateHeard] = useState(0);
  // The page renders once more after it hydrates, as app pages do (useHydrated, a field that
  // registers its description), and only then sets the marker.
  const after = useHydrated();
  useEffect(() => {
    if (after) document.documentElement.dataset.hydrated = '1';
  }, [after]);
  return (
    <LocaleProvider locale="en-US">
      <main className="hx-page">
        <form method="post" action="/posted" className="hx-form hx-choices">
          <Checkbox name="early" value="yes">
            Early box
          </Checkbox>
          <Checkbox name="kept" value="yes" defaultChecked>
            Kept box
          </Checkbox>
          <Checkbox name="led" value="yes" checked={led} onChange={setLed}>
            Led box
          </Checkbox>
          <p data-testid="led">{led ? 'on' : 'off'}</p>
          <Checkbox name="still" value="yes" defaultChecked onChange={() => setHeard((count) => count + 1)}>
            Still box
          </Checkbox>
          <p data-testid="heard">{heard}</p>
          <MuxCheckbox name="lone" value="yes">
            Lone box
          </MuxCheckbox>
          <RadioGroup label="Pick" name="pick" defaultValue="one">
            <Radio value="one">One</Radio>
            <Radio value="two">Two</Radio>
            <Radio value="three">Three</Radio>
          </RadioGroup>
          <RadioGroup
            label="Fresh"
            name="fresh"
            options={[
              { value: 'a', label: 'Fresh A' },
              { value: 'b', label: 'Fresh B' },
            ]}
          />
          <RadioGroup label="Steer" name="steer" value={steer} onChange={setSteer}>
            <Radio value="left">Left</Radio>
            <Radio value="right">Right</Radio>
          </RadioGroup>
          <p data-testid="steer">{steer}</p>
          <CheckboxGroup label="Set" name="set" defaultValue={['x']}>
            <MuxCheckbox value="x">Set X</MuxCheckbox>
            <MuxCheckbox value="y">Set Y</MuxCheckbox>
            <MuxCheckbox value="z">Set Z</MuxCheckbox>
            <Checkbox value="w" onChange={() => setBoxHeard((count) => count + 1)}>
              Set W
            </Checkbox>
          </CheckboxGroup>
          <p data-testid="box-heard">{boxHeard}</p>
          <Switch label="Flip" name="flip" value="on" defaultSelected onChange={setFlip} />
          <p data-testid="flip">{flip ? 'on' : 'off'}</p>
          <SwitchField.Root name="lamp" value="on">
            <SwitchField.Button>
              <SwitchField.Thumb />
              Lamp
            </SwitchField.Button>
          </SwitchField.Root>
          <Switch label="Locked" name="locked" value="on" readOnly onChange={() => setLocked((count) => count + 1)} />
          <RadioGroup label="Fixed" name="fixed" defaultValue="still" readOnly onChange={() => setLocked((count) => count + 1)}>
            <Radio value="still">Still</Radio>
            <Radio value="moved">Moved</Radio>
          </RadioGroup>
          <p data-testid="locked">{locked}</p>
          <Select label="Size" name="size" items={['s', 'm', 'l']} value={size} onChange={setSize} />
          <p data-testid="size">{size}</p>
          <Select label="Tone" name="tone" items={['calm', 'loud']} defaultValue="calm" onChange={setTone} />
          <p data-testid="tone">{tone}</p>
          <Button type="submit">Send</Button>
        </form>
        {/* A select that mounts once the page has hydrated, with a value none of its options has. */}
        <button type="button" onClick={() => setLate(true)}>
          Add late select
        </button>
        {late && <Select label="Late" items={['p', 'q']} value="none" onChange={() => setLateHeard((count) => count + 1)} />}
        <p data-testid="late-heard">{lateHeard}</p>
      </main>
    </LocaleProvider>
  );
}
