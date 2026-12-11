'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CreateBusinessForm } from '@/components/create-business-form';
import { useAuth } from '@/lib/auth';

export default function OnboardingPage() {
  const { reloadMe, selectBusiness } = useAuth();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Set up your business</CardTitle>
        <CardDescription>
          This creates your public booking page. You can change everything later.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CreateBusinessForm
          submitLabel="Create my booking page"
          onCreated={async (business) => {
            selectBusiness(business.id);
            // The new membership makes the dashboard shell route to the overview.
            await reloadMe();
          }}
        />
      </CardContent>
    </Card>
  );
}
