import { useRouteContext } from '@tanstack/react-router';

import { Home } from '../../features/home/Home.tsx';

/** Home: start a project from a prompt, or go back to a recent one. */
export function HomeScreen() {
  const { client } = useRouteContext({ from: '__root__' });
  return <Home client={client} />;
}
