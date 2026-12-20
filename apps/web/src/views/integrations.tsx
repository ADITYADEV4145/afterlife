import type { Run } from '../api/contract';
import { ProviderLogo } from '../brand';
import { Status } from '../ui';

export function Integrations({
  run,
  sample,
  link,
}: {
  run?: Run;
  sample: boolean;
  link: (view: string) => string;
}) {
  const providers = [
    ['Slack', 'Preview only'],
    ['Discord', 'Preview only'],
    ['Email', 'Manual HTML export'],
    ['WhatsApp Business', 'Not configured'],
    ['Apple Messages', 'Not reported'],
    ['Voice briefing', 'Not configured'],
    ['GitHub', 'Not reported'],
    ['SonarQube', run?.integrations.sonar ?? 'Not reported'],
    ['Omega', run?.integrations.omega ?? 'Not reported'],
    ['Tirion', run?.integrations.tirion ?? 'Not reported'],
  ];
  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1>Integrations</h1>
          <p>Provider readiness and report channels. No delivery is inferred from a preview.</p>
        </div>
        <a className="button" href={link('dispatch')}>
          Open Dispatch
        </a>
      </header>
      <div className="table-scroll campaign-list">
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Status</th>
              <th>Last delivery</th>
            </tr>
          </thead>
          <tbody>
            {providers.map(([provider, status]) => (
              <tr key={provider}>
                <td>
                  <span className="agent-name">
                    <ProviderLogo name={provider} />
                    {provider}
                  </span>
                </td>
                <td>
                  <Status value={status} label={status} />
                </td>
                <td>Not reported</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        {sample ? 'This sample does not contact any provider. ' : ''}Provider configuration and
        delivery history are not available through the dashboard API.
      </p>
    </div>
  );
}
