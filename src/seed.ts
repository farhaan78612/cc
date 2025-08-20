import { PrismaClient, UserRole, IssueStatus } from '@prisma/client';
import bcrypt from 'bcrypt';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';

dotenv.config();

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL environment variable is not set');
}

const prisma = new PrismaClient();

async function seed() {
  try {
    console.log('Starting seed...');

    // console.log('Cleaning database...');
    // await prisma.$transaction([
    //   prisma.ballot.deleteMany(),
    //   prisma.vote.deleteMany(),
    //   prisma.resolution.deleteMany(),
    //   prisma.notification.deleteMany(),
    //   prisma.booking.deleteMany(),
    //   prisma.amenity.deleteMany(),
    //   prisma.document.deleteMany(),
    //   prisma.issue.deleteMany(),
    //   prisma.unit.deleteMany(),
    //   prisma.complex.deleteMany(),
    //   prisma.user.deleteMany(),
    // ]);

    const hashedPassword = await bcrypt.hash('password123', 10);
    const managingAgent = await prisma.user.create({
      data: {
        email: 'agent@example.com',
        password: hashedPassword,
        fullName: 'John Manager',
        phone: '0123456789',
        countryCode: '+27',
        role: UserRole.managingAgent
      }
    });

    const trustee = await prisma.user.create({
      data: {
        email: 'trustee@example.com',
        password: hashedPassword,
        fullName: 'Tom Trustee',
        phone: '0123456790',
        countryCode: '+27',
        role: UserRole.trustee
      }
    });


    const complex = await prisma.complex.create({
      data: {
        name: 'Ocean View Complex',
        address: '123 Beach Road, Cape Town',
        managingAgentId: managingAgent.id,
        trustees: {
          connect: [{ id: trustee.id }]
        }
      }
    });

    const amenities = await Promise.all([
      prisma.amenity.create({
        data: {
          name: 'Swimming Pool',
          description: 'Outdoor swimming pool with sun loungers',
          availability: '06:00 - 22:00 daily',
          complexId: complex.id
        }
      }),
      prisma.amenity.create({
        data: {
          name: 'Tennis Court',
          description: 'Tennis court with night lighting',
          availability: '08:00 - 20:00 daily',
          complexId: complex.id
        }
      }),
      prisma.amenity.create({
        data: {
          name: 'Clubhouse',
          description: 'Clubhouse with kitchen and entertainment area',
          availability: 'By booking only',
          complexId: complex.id
        }
      })
    ]);

    const residentsData = [
      {
        email: 'resident1@example.com',
        password: hashedPassword,
        fullName: 'Alice Resident',
        phone: '0123456781',
        countryCode: '+27',
        role: UserRole.resident,
        unit: {
          unitNumber: 'A101',
          participationQuota: 25.00,
          numberOfResidents: 2,
          parkingSpots: ['P1', 'P2'],
          pets: 'Dog'
        }
      },
      {
        email: 'resident2@example.com',
        password: hashedPassword,
        fullName: 'Bob Resident',
        phone: '0123456782',
        countryCode: '+27',
        role: UserRole.resident,
        unit: {
          unitNumber: 'A102',
          participationQuota: 30.00,
          numberOfResidents: 3,
          parkingSpots: ['P3'],
          pets: 'Cat'
        }
      },
      {
        email: 'owner1@example.com',
        password: hashedPassword,
        fullName: 'Carol Owner',
        phone: '0123456783',
        countryCode: '+27',
        role: UserRole.owner,
        unit: {
          unitNumber: 'B101',
          participationQuota: 28.50,
          numberOfResidents: 2,
          parkingSpots: ['P4', 'P5'],
          pets: 'None'
        }
      }
    ];

    const createdUsers = [];
    for (const userData of residentsData) {
      const { unit: unitData, ...userInfo } = userData;
      
      const user = await prisma.user.create({
        data: userInfo
      });
      createdUsers.push(user);
      
      const unit = await prisma.unit.create({
        data: {
          ...unitData,
          complexId: complex.id,
          ownerId: user.role === UserRole.owner ? user.id : null,
          residentId: user.id
        }
      });
    }

    const issueCategories = [
      'maintenance', 'security', 'noise', 
      'building', 'parking', 'water', 
      'electrical', 'other'
    ];
    const issueLocations = ['Kitchen', 'Bathroom', 'Living Room', 'Bedroom', 'Common Area'];
    const issueStatuses = [IssueStatus.pending, IssueStatus.urgent, IssueStatus.resolved];

    for (const user of createdUsers) {
      const units = await prisma.unit.findMany({
        where: {
          OR: [
            { residentId: user.id },
            { ownerId: user.id }
          ]
        }
      });
      
      if (units.length > 0) {
        for (let i = 0; i < 2; i++) {
          const unit = units[0]; 
          const issue = await prisma.issue.create({
            data: {
              issueCode: generateIssueCode(),
              title: `Sample Issue ${i + 1} for ${user.fullName}`,
              description: `This is a sample issue description for testing purposes. Created by ${user.fullName} for unit ${unit.unitNumber}.`,
              category: issueCategories[Math.floor(Math.random() * issueCategories.length)],
              location: issueLocations[Math.floor(Math.random() * issueLocations.length)],
              status: issueStatuses[Math.floor(Math.random() * issueStatuses.length)],
              images: [],
              complexId: complex.id,
              unitId: unit.id,
              reportedById: user.id
            }
          });
        }
      }
    }


    const documentData = [
      {
        title: 'Complex Rules and Regulations',
        description: 'Official rules and regulations for all residents',
        filePath: 'docs/rules.pdf',
        fileSize: 250000,
      },
      {
        title: 'Annual Budget 2024',
        description: 'Annual budget for the complex',
        filePath: 'docs/budget_2024.pdf',
        fileSize: 175000,
      },
      {
        title: 'Meeting Minutes - January',
        description: 'Trustee meeting minutes',
        filePath: 'docs/minutes_jan.pdf',
        fileSize: 120000,
      }
    ];

    for (const doc of documentData) {
      await prisma.document.create({
        data: {
          ...doc,
          complexId: complex.id,
          uploadedById: managingAgent.id,
        }
      });
    }

    await prisma.notification.create({
      data: {
        heading: 'Welcome to the Complex',
        text: 'Welcome to our digital platform for Ocean View Complex. Please update your profile information.',
        isUrgent: false,
        sentToAll: true,
        complexId: complex.id,
        sentById: managingAgent.id,
        recipients: createdUsers.map(user => user.id)
      }
    });

    console.log('Seed completed successfully');
  } catch (error) {
    console.error('Seed failed:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

const generateIssueCode = () => {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(-4).toUpperCase();
  return `ISS-${timestamp.slice(-4)}${random}`;
};

seed()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });