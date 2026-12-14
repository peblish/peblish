import { Button } from '@peblish/ui/components/button';
import { Checkbox } from '@peblish/ui/components/checkbox';
import { RadioGroup } from '@peblish/ui/components/radio-group';
import { Text } from '@peblish/ui/components/text';
import { useState, type FormEvent } from 'react';

/**
 * A checkbox and two radio groups in a form, for the e2e check that a choice made before the page
 * hydrates is kept: the box and one group are held by this page, which shows what it last heard
 * from them, and the other group has no choice until one is made. Sending shows what the form
 * would post instead of posting it.
 */
export function ChosenFields() {
  const [marked, setMarked] = useState(false);
  const [kind, setKind] = useState<'plain' | 'linked'>('plain');
  const [sent, setSent] = useState('');
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSent(Array.from(new FormData(event.currentTarget), ([name, value]) => `${name}=${String(value)}`).join('&'));
  };
  return (
    <form aria-label="Chosen fields" className="kit-stack" data-testid="kit-chosen" onSubmit={send}>
      <Checkbox name="marked" value="yes" checked={marked} onChange={setMarked}>
        Marked
      </Checkbox>
      <RadioGroup<'plain' | 'linked'>
        label="Kind"
        name="kind"
        orientation="horizontal"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'plain', label: 'Plain' },
          { value: 'linked', label: 'Linked' },
        ]}
      />
      <Text as="p" data-testid="kit-chosen-heard">
        {`${marked ? 'marked' : 'unmarked'} ${kind}`}
      </Text>
      <RadioGroup
        label="Unset"
        name="unset"
        orientation="horizontal"
        options={[
          { value: 'first', label: 'First' },
          { value: 'second', label: 'Second' },
        ]}
      />
      <Button type="submit" variant="primary">
        Send chosen
      </Button>
      <Text as="p" data-testid="kit-chosen-sent">
        {sent}
      </Text>
    </form>
  );
}
