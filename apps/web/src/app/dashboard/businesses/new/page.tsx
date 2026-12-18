'use client';

import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CreateBusinessForm } from '@/components/create-business-form';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '../../dashboard-shell';

/** A second (or third…) business for the same login, e.g. another branch or a different shop. */
export default function NewBusinessPage() {
  const { reloadMe, selectBusiness } = useAuth();
  const router = useRouter();

  return (
    <>
      <PageHeader
        title="Add a business"
        description="It gets its own booking page, services, staff and bookings. Switch between your businesses from the menu."
      />
      <Card className="max-w-xl">
        <CardContent>
          <CreateBusinessForm
            submitLabel="Create business"
            onCreated={async (business) => {
              await reloadMe();
              selectBusiness(business.id);
              toast.success(`${business.name} is ready. Add its services next.`);
              router.push('/dashboard');
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
