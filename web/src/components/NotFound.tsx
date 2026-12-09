import { Alert, Stack } from '@mui/material';
import { ButtonLink } from './links';

export function NotFound({ message = 'Page not found.' }: { message?: string }) {
  return (
    <Stack spacing={2} sx={{ maxWidth: 640 }}>
      <Alert severity="info">{message}</Alert>
      <ButtonLink to="/" variant="outlined" sx={{ alignSelf: 'flex-start' }}>
        Back to the fleet
      </ButtonLink>
    </Stack>
  );
}
