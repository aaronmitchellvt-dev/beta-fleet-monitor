/// <reference types="vite/client" />
import { AppBar, Badge, Box, Container, CssBaseline, ThemeProvider, Toolbar, Typography, createTheme } from '@mui/material';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { HeadContent, Outlet, Scripts, createRootRouteWithContext } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { openAlertsQuery } from '../api/queries';
import { ButtonLink } from '../components/links';

// Dark theme: an operations dashboard is often on a wall screen or in a dim room.
const theme = createTheme({
  palette: { mode: 'dark', primary: { main: '#4fc3f7' }, background: { default: '#0b1016', paper: '#121a23' } },
  shape: { borderRadius: 10 },
});

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Beta Fleet Monitor' },
    ],
  }),
  component: RootComponent,
});

function RootComponent() {
  return (
    <RootDocument>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <AppBar position="sticky" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
          <Toolbar sx={{ gap: 1 }}>
            <Typography variant="h6" sx={{ fontWeight: 700, mr: 3 }}>
              Beta Fleet Monitor
            </Typography>
            <NavButton to="/">Fleet</NavButton>
            <NavButton to="/chargers">Chargers</NavButton>
            <AlertsNavButton />
          </Toolbar>
        </AppBar>
        <Container maxWidth="xl" sx={{ py: 3 }}>
          <Outlet />
        </Container>
      </ThemeProvider>
      <ReactQueryDevtools buttonPosition="bottom-left" />
    </RootDocument>
  );
}

function NavButton({ to, children }: { to: '/' | '/chargers' | '/alerts'; children: ReactNode }) {
  return (
    <ButtonLink
      to={to}
      color="inherit"
      activeOptions={{ exact: to === '/' }}
      activeProps={{ sx: { color: 'primary.main' } }}
    >
      {children}
    </ButtonLink>
  );
}

/** Shows how many CRITICAL alerts are open, from the same cache the alerts page uses. */
function AlertsNavButton() {
  const { data } = useQuery(openAlertsQuery('CRITICAL'));
  return (
    <Badge badgeContent={data?.length ?? 0} color="error" max={99}>
      <NavButton to="/alerts">Alerts</NavButton>
    </Badge>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
