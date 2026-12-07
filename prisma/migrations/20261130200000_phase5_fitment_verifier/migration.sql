ALTER TABLE "VehicleEquipmentFitment"
  ADD CONSTRAINT "VehicleEquipmentFitment_verifiedById_fkey"
  FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
